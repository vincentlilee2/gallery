#!/usr/bin/env python3
"""Gallery 语义搜索服务（CLIP 本地）
- 加载 CLIP ViT-B-32 (MPS 加速)
- 全库图片嵌入 → 缓存到 ~/Pictures/.gallery-clip-index.npz
- HTTP API: /health, /index_status, /search?q=文本, /search_img?path=图片
- 供 gallery node 后端代理调用
"""
import os, sys, json, time, threading
import numpy as np
import torch
import torch.nn.functional as F
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from clip_translate import translate_query

BASE = os.environ.get('GALLERY_DIR') or os.path.expanduser('~/Pictures/vincent')
# 实测结论：英文模型 ViT-B-32 + 中文翻译表 效果最佳（狗→dog 排名第1）
# xlm 多语言模型中文对齐弱（狗 仅排21），弃用
MODEL_NAME = os.environ.get('CLIP_MODEL', 'ViT-B-32')
MODEL_PRETRAINED = os.environ.get('CLIP_PRETRAINED', 'laion2b_s34b_b79k')
INDEX_FILE = os.path.expanduser('~/.gallery-clip-index.npz')
PORT = int(os.environ.get('CLIP_PORT', '18912'))

# 排除目录（待移除不参与语义索引，但可搜）
SKIP_DIRS = {'待移除'}

# ─── HTTP 极简服务 ───
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

state = {
    'model_ready': False,
    'index_ready': False,
    'indexing': False,
    'total': 0,
    'indexed': 0,
    'error': None,
    'model': None,
    'preprocess': None,
    'tokenizer': None,
    'embeddings': None,   # np.array [N, 512]
    'rels': None,         # list[str]
}

def load_model():
    import open_clip
    model, _, preprocess = open_clip.create_model_and_transforms(
        MODEL_NAME, pretrained=MODEL_PRETRAINED)
    model.eval()
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    model = model.to(device)
    tokenizer = open_clip.get_tokenizer(MODEL_NAME)
    state['model'] = model
    state['preprocess'] = preprocess
    state['tokenizer'] = tokenizer
    state['device'] = device
    state['model_ready'] = True

def collect_images(base):
    """收集所有图片文件（含待移除）"""
    imgs = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        for f in files:
            if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')):
                imgs.append(os.path.join(root, f))
    return imgs

def build_index():
    """全库嵌入（分块，进度更新）"""
    if state['indexing']:
        return
    state['indexing'] = True
    state['error'] = None
    try:
        from PIL import Image
        imgs = collect_images(BASE)
        state['total'] = len(imgs)
        state['indexed'] = 0
        model = state['model']
        preprocess = state['preprocess']
        device = state['device']

        embs_list = []
        rels = []
        CHUNK = 64
        for i in range(0, len(imgs), CHUNK):
            chunk = imgs[i:i+CHUNK]
            batch = []
            for p in chunk:
                try:
                    img = Image.open(p).convert('RGB')
                    batch.append(preprocess(img))
                    rels.append(os.path.relpath(p, BASE))
                except Exception:
                    pass
            if batch:
                with torch.no_grad():
                    x = torch.stack(batch).to(device)
                    e = F.normalize(model.encode_image(x), dim=-1)
                    embs_list.append(e.cpu().numpy())
            state['indexed'] = min(i + CHUNK, len(imgs))
            if i % 256 == 0:
                print(f"索引中: {state['indexed']}/{state['total']}", flush=True)

        if embs_list:
            embeddings = np.concatenate(embs_list)
            np.savez(INDEX_FILE, embeddings=embeddings, rels=np.array(rels))
            state['embeddings'] = embeddings
            state['rels'] = rels
        state['index_ready'] = True
        print(f"索引完成: {len(rels)} 张 → {INDEX_FILE}", flush=True)
    except Exception as e:
        state['error'] = str(e)
        print(f"索引失败: {e}", flush=True)
    finally:
        state['indexing'] = False

def load_index():
    """启动时尝试加载已有索引"""
    if os.path.exists(INDEX_FILE):
        try:
            data = np.load(INDEX_FILE, allow_pickle=True)
            state['embeddings'] = data['embeddings']
            state['rels'] = list(data['rels'])
            state['index_ready'] = True
            state['total'] = len(state['rels'])
            state['indexed'] = len(state['rels'])
            print(f"已加载索引: {len(state['rels'])} 张", flush=True)
            return True
        except Exception as e:
            print(f"索引加载失败: {e}", flush=True)
    return False

def search_text(q, k=60, from_date=None, to_date=None):
    """文本语义搜索（支持日期范围过滤，按 rel 路径首段年份）"""
    if not state['index_ready'] or state['embeddings'] is None:
        return {'error': '索引未就绪', 'indexing': state['indexing'], 'indexed': state['indexed'], 'total': state['total']}
    # 中文查询 → 英文翻译（英文模型对中文嵌入失效，翻译后效果最佳）
    orig_q = q
    translated = translate_query(q)
    if translated != orig_q:
        print(f"翻译: 「{orig_q}」 → 「{translated}」", flush=True)
    tokenizer = state['tokenizer']
    model = state['model']
    device = state['device']
    with torch.no_grad():
        txt = tokenizer([translated]).to(device)
        t_emb = F.normalize(model.encode_text(txt), dim=-1).cpu().numpy()
    scores = state['embeddings'] @ t_emb.T  # [N,1]
    order = np.argsort(-scores.flatten())
    all_flat = scores.flatten()
    # 动态阈值：取最高分 - 0.02（宁少勿滥），绝对下限 0.28
    max_score = float(all_flat[order[0]])
    threshold = max(max_score - 0.02, 0.28)
    results = []
    seen = set()  # 去重：同编号多版本只保留最高分一个
    for i in order:
        rel = state['rels'][i]
        sc = float(all_flat[i])
        # PNG 截图降权：PNG 多为截图/编辑版（相机 PNG 极少），分数 ×0.95；
        # 且不在地点子目录的（如 2018/IMG_xxx.PNG 根目录级）是编辑版，再 ×0.92
        if rel.lower().endswith('.png'):
            sc = sc * 0.95
            segs = rel.split('/')
            if len(segs) == 2:  # 年份/文件.PNG（根目录级，非地点子目录）
                sc = sc * 0.92
        if sc < threshold:
            break  # 排序后低于阈值即停止
        # 日期过滤：rel 首段年份（如 2016/xxx）
        if from_date or to_date:
            m = rel.split('/')[0]
            year = m if m.isdigit() and len(m) == 4 else None
            if year:
                if from_date and year < from_date[:4]:
                    continue
                if to_date and year > to_date[:4]:
                    continue
            elif from_date or to_date:
                # 无年份（视频/未标注/待移除等）→ 不参与日期过滤搜索
                continue
        # 去重：提取编号（IMG_XXXX / IMG_YYYYMMDD_xxx），同编号多版本只留一个
        import re as _re
        m2 = _re.search(r'(IMG[_-]\d{4}|IMG_20\d{6}|DSC_\d{4}|IMG_\d{8})', rel)
        key = m2.group(1) if m2 else rel
        if key in seen:
            continue
        seen.add(key)
        results.append({'rel': rel, 'score': sc})
        if len(results) >= k:
            break
    return {'results': results, 'indexing': state['indexing'], 'threshold': threshold, 'max_score': max_score}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        path = u.path
        qs = parse_qs(u.query)
        if path == '/health':
            self._json({'ok': True, 'model_ready': state['model_ready'],
                        'index_ready': state['index_ready'], 'indexing': state['indexing'],
                        'indexed': state['indexed'], 'total': state['total'],
                        'device': state.get('device', '')})
        elif path == '/index_status':
            self._json({'index_ready': state['index_ready'], 'indexing': state['indexing'],
                        'indexed': state['indexed'], 'total': state['total'], 'error': state['error']})
        elif path == '/search':
            q = qs.get('q', [''])[0]
            k = int(qs.get('k', ['60'])[0])
            from_date = qs.get('from', [None])[0]
            to_date = qs.get('to', [None])[0]
            if not q:
                self._json({'error': '缺少 q 参数'}, 400)
                return
            self._json(search_text(q, k, from_date, to_date))
        else:
            self._json({'error': 'not found'}, 404)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.end_headers()

def main():
    print(f"CLIP 语义搜索服务启动 (port {PORT})", flush=True)
    t = threading.Thread(target=load_model, daemon=True)
    t.start()
    # 后台加载模型；模型就绪后若无索引则构建
    def after_model():
        while not state['model_ready']:
            time.sleep(0.5)
        if not load_index():
            threading.Thread(target=build_index, daemon=True).start()
    threading.Thread(target=after_model, daemon=True).start()
    HTTPServer(('127.0.0.1', PORT), Handler).serve_forever()

if __name__ == '__main__':
    main()
