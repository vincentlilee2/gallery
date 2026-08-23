import React, { useState, useEffect, useCallback } from 'react';

const API = '/api';
const PREVIEW_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tiff', '.tif', '.heic', '.heif', '.nef', '.cr2', '.arw', '.mp4', '.mov', '.m4v', '.webm']);

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function formatDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 特殊目录固定入口
const SPECIAL_DIRS = [
  { name: '📁 全部', rel: '' },
  { name: '🗑 待移除', rel: '待移除' },
  { name: '❓ 未标注', rel: '未标注' },
  { name: '🎬 视频', rel: '视频' },
];

function App() {
  const [bindDir, setBindDir] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [tree, setTree] = useState({});       // rel -> {dirs: [...]}
  const [files, setFiles] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [lightbox, setLightbox] = useState(null); // {index, files}
  const [expanded, setExpanded] = useState({});   // rel -> bool
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [toast, setToast] = useState(null);
  const [showMovePicker, setShowMovePicker] = useState(null);
  const [dragRel, setDragRel] = useState(null);      // 正在拖拽的文件 rel
  const [dragOverDir, setDragOverDir] = useState(null);  // 鼠标悬停的目录 rel
  const [confirmDelete, setConfirmDelete] = useState(null);  // {rel, name} 待确认删除
  const dragStateRef = React.useRef(null);  // 手动拖拽状态 {startX,startY,rel,dragging}
  const [searchMode, setSearchMode] = useState(false);  // 搜索模式（替代目录浏览）
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFrom, setSearchFrom] = useState('');
  const [searchTo, setSearchTo] = useState('');
  const [searching, setSearching] = useState(false);

  // 初始：获取绑定目录 + 根目录树
  useEffect(() => {
    fetch(`${API}/settings`).then(r => r.json()).then(d => {
      setBindDir(d.bindDir);
      const rootName = d.bindDir.split('/').pop();
      setTree(prev => ({ ...prev, '': { rootName, dirs: [] } }));
      loadDirs('');
    });
  }, []);

  const loadDirs = useCallback(async (rel) => {
    try {
      const r = await fetch(`${API}/dirs?path=${encodeURIComponent(rel || '')}`);
      const d = await r.json();
      if (d.dirs) {
        setTree(prev => ({ ...prev, [rel]: d }));
      }
    } catch (e) { console.error('loadDirs', e); }
  }, []);

  const loadFiles = useCallback(async (rel, p = 1) => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/files?path=${encodeURIComponent(rel || '')}&page=${p}&pageSize=60`);
      const d = await r.json();
      setFiles(d.files || []);
      setTotal(d.total || 0);
      setPage(d.page || 1);
      setHasMore(!!d.hasMore);
    } catch (e) { console.error('loadFiles', e); }
    finally { setLoading(false); }
  }, []);

  // 滚动到底部加载更多（追加模式）
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || loading) return;
    setLoadingMore(true);
    try {
      const next = page + 1;
      const r = await fetch(`${API}/files?path=${encodeURIComponent(currentPath || '')}&page=${next}&pageSize=60`);
      const d = await r.json();
      setFiles(prev => [...prev, ...(d.files || [])]);
      setPage(d.page || next);
      setHasMore(!!d.hasMore);
    } catch (e) { console.error('loadMore', e); }
    finally { setLoadingMore(false); }
  }, [currentPath, page, hasMore, loadingMore, loading]);

  const navigate = useCallback((rel) => {
    setCurrentPath(rel || '');
    setFiles([]);
    loadFiles(rel || '', 1);
    if (rel) loadDirs(rel);
    // 日期范围自动匹配：目录首段是年份（如 2016、2016/法国）→ 设该年范围；否则不限
    const yearMatch = String(rel || '').match(/^(20\d{2})/);
    if (yearMatch) {
      setSearchFrom(`${yearMatch[1]}-01-01`);
      setSearchTo(`${yearMatch[1]}-12-31`);
    } else {
      setSearchFrom('');
      setSearchTo('');
    }
  }, [loadFiles, loadDirs]);

  // 滚动到底部 → 加载更多
  useEffect(() => {
    const grid = document.querySelector('.file-grid');
    const onScroll = () => {
      if (grid && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 300) {
        loadMore();
      }
    };
    if (grid) grid.addEventListener('scroll', onScroll);
    return () => { if (grid) grid.removeEventListener('scroll', onScroll); };
  }, [loadMore, currentPath]);

  // 键盘导航（灯箱打开时左右切换/Esc 关闭）
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e) => {
      if (e.key === 'ArrowLeft') setLightbox(l => ({ ...l, index: (l.index - 1 + l.files.length) % l.files.length }));
      if (e.key === 'ArrowRight') setLightbox(l => ({ ...l, index: (l.index + 1) % l.files.length }));
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  // toast 自动消失
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const postJSON = async (url, body) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.json();
  };
  const showError = (e) => setToast({ type: 'error', msg: (e && e.error) || '操作失败' });
  const showOk = (msg) => setToast({ type: 'ok', msg });
  const refresh = () => { loadFiles(currentPath, 1); if (currentPath) loadDirs(currentPath); loadDirs(''); };

  const doDelete = async (rel, isDir = false) => {
    const label = isDir ? `目录「${rel.split('/').pop()}」及其中所有内容` : `文件「${rel.split('/').pop()}」`;
    if (!window.confirm(`确定要删除${label}吗？\n此操作将永久删除本地文件，无法撤销！`)) return;
    const d = await postJSON(`${API}/delete`, { path: rel });
    if (d.ok) { showOk(`已删除 ${d.removed} 个文件`); setSelected(new Set()); refresh(); }
    else showError(d);
  };

  const doDeleteSelected = async () => {
    const n = selected.size;
    if (!window.confirm(`确定要删除选中的 ${n} 个文件吗？\n此操作将永久删除本地文件，无法撤销！`)) return;
    let removed = 0;
    for (const rel of selected) {
      const d = await postJSON(`${API}/delete`, { path: rel });
      if (d.ok) removed += d.removed || 1;
    }
    showOk(`已删除 ${removed} 个文件`); setSelected(new Set()); refresh();
  };

  // 确认后执行删除（面板删除按钮用）
  const doDeleteOne = async (rel, name) => {
    const d = await postJSON(`${API}/delete`, { path: rel });
    if (d.ok) {
      showOk(`已删除「${name}」`);
      setConfirmDelete(null);
      setLightbox(l => {
        if (!l) return l;
        const newFiles = l.files.filter(f => f.rel !== rel);
        if (newFiles.length === 0) return null;
        return { files: newFiles, index: Math.min(l.index, newFiles.length - 1) };
      });
      refresh();
    } else showError(d);
  };

  const doMkdir = async () => {
    const name = window.prompt('新目录名称：', '');
    if (!name) return;
    const d = await postJSON(`${API}/mkdir`, { path: currentPath, name });
    if (d.ok) { showOk(`已创建目录「${name}」`); loadDirs(currentPath || ''); loadDirs(''); }
    else showError(d);
  };

  const doMove = async (targetRel) => {
    const n = selected.size;
    let okCount = 0;
    for (const rel of selected) {
      const d = await postJSON(`${API}/move`, { from: rel, to: targetRel });
      if (d.ok) okCount++;
      else showError(d);
    }
    if (okCount > 0) { showOk(`已移动 ${okCount}/${n} 个`); setSelected(new Set()); refresh(); }
  };

  const doCopy = async (targetRel) => {
    const n = selected.size;
    let okCount = 0;
    for (const rel of selected) {
      const d = await postJSON(`${API}/copy`, { from: rel, to: targetRel });
      if (d.ok) okCount++;
    }
    if (okCount > 0) { showOk(`已复制 ${okCount}/${n} 个`); setSelected(new Set()); refresh(); }
  };

  // ─── 搜索 ───
  const doSearch = async (page = 1) => {
    setSearching(true);
    try {
      // 语义搜索（CLIP，按相关度排序，无分页）+ 日期范围过滤
      const params = new URLSearchParams();
      params.set('q', searchQuery.trim());
      params.set('k', '120');
      if (searchFrom) params.set('from', searchFrom);
      if (searchTo) params.set('to', searchTo);
      const r = await fetch(`${API}/semantic-search?${params}`);
      const d = await r.json();
      setFiles(d.files || []);
      setTotal(d.total || 0);
      setPage(d.page || 1);
      setHasMore(false);  // 语义搜索不分页
      setSearchMode(true);
    } catch (e) { showError(e); }
    finally { setSearching(false); }
  };

  const exitSearch = () => {
    setSearchMode(false);
    setSearchQuery('');
    setSearchFrom('');
    setSearchTo('');
    loadFiles(currentPath, 1);
  };

  // HEIC/HEIF 等浏览器无法直接渲染的格式 → 用后端转好的 JPEG 预览
  const isHeic = (name) => /\.(heic|heif)$/i.test(name);
  const previewSrc = (rel, name) => {
    if (isHeic(name)) return `${API}/thumb?path=${encodeURIComponent(rel)}&size=1600`;
    return `${API}/file?path=${encodeURIComponent(rel)}`;
  };

  // ─── 拖拽移动 ───
  const handleDragStart = (e, rel) => {
    setDragRel(rel);
    e.dataTransfer.setData('text/plain', rel);
    e.dataTransfer.effectAllowed = 'move';
    // 用 canvas 生成 96px 小幽灵图（放大图拖动时避免整张大图遮挡左侧目录）
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#2a3a5c';
      ctx.fillRect(0, 0, 96, 96);
      ctx.strokeStyle = '#8ab4f8';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, 94, 94);
      ctx.font = '34px serif';
      ctx.textAlign = 'center';
      ctx.fillText('🖼️', 48, 48);
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      const name = rel.split('/').pop();
      ctx.fillText(name.length > 12 ? name.slice(0, 11) + '…' : name, 48, 74);
      e.dataTransfer.setDragImage(canvas, 48, 48);
    } catch (err) { /* 幽灵图失败不影响拖拽 */ }
  };

  const handleDrop = async (e, targetRel, relOverride) => {
    e.preventDefault();
    e.stopPropagation();
    // relOverride 用于手动拖拽（无 dataTransfer 且 dragRel 闭包陈旧）
    const rel = relOverride || dragRel || e.dataTransfer.getData('text/plain');
    setDragRel(null);
    setDragOverDir(null);
    if (!rel) return;
    const fromDir = rel.split('/').slice(0, -1).join('/');
    if (fromDir === targetRel) {
      showOk('已在同一目录');
      return;
    }
    const d = await postJSON(`${API}/move`, { from: rel, to: targetRel });
    if (d.ok) {
      showOk(`已移动「${rel.split('/').pop()}」→ ${targetRel || '根目录'}`);
      // 移动成功后：从预览列表移除该文件，自动显示同目录下一张（移走=不再显示）
      setLightbox(l => {
        if (!l) return l;
        const newFiles = l.files.filter(f => f.rel !== rel);
        if (newFiles.length === 0) return null;  // 全移完 → 关闭面板
        return { files: newFiles, index: Math.min(l.index, newFiles.length - 1) };
      });
      refresh();
    } else showError(d);
  };

  // ─── 手动拖拽（视频等原生 drag 不可靠的场合）───
  const startManualDrag = (e, rel) => {
    if (e.button !== 0) return;  // 仅左键
    dragStateRef.current = { startX: e.clientX, startY: e.clientY, rel, dragging: false };
    const onMove = (ev) => {
      const st = dragStateRef.current;
      if (!st) return;
      if (!st.dragging && Math.hypot(ev.clientX - st.startX, ev.clientY - st.startY) > 8) {
        st.dragging = true;
        setDragRel(st.rel);
      }
      if (st.dragging) {
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const row = el && el.closest ? el.closest('.tree-row') : null;
        setDragOverDir(row ? row.getAttribute('data-rel') : null);
      }
    };
    const onUp = (ev) => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      const st = dragStateRef.current;
      dragStateRef.current = null;
      if (st && st.dragging) {
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const row = el && el.closest ? el.closest('.tree-row') : null;
        if (row) handleDrop(ev, row.getAttribute('data-rel'), st.rel);
        setDragRel(null);
        setDragOverDir(null);
      }
    };
    // pointer 事件（现代浏览器统一鼠标/触摸，最可靠）+ mouse 兜底
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  // 手动拖拽兜底：若原生 drag 可用也接受（图片/视频都能用）
  const handleNativeDrop = (e, targetRel) => {
    // 若已在手动拖拽中，忽略原生 drop（避免双触发）
    if (dragStateRef.current) return;
    handleDrop(e, targetRel);
  };

  // 目录树节点
  const TreeRow = ({ rel, name, depth }) => {
    const isOpen = !!expanded[rel];
    const node = tree[rel];
    const childCount = node ? node.dirs.length : 0;
    const hasChildren = childCount > 0;

    const toggle = (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      const next = !isOpen;
      setExpanded(prev => ({ ...prev, [rel]: next }));
      if (next && !tree[rel]) loadDirs(rel);
    };

    // 点击行：第一次点击=展开子目录+展示图片；再次点击=收起+展示图片
    const go = () => {
      const next = !isOpen;          // 未展开→展开；已展开→收起
      setExpanded(prev => ({ ...prev, [rel]: next }));
      if (next && !tree[rel]) loadDirs(rel);  // 展开时确保子目录已加载
      navigate(rel);
    };

    return (
      <div className="tree-node">
        <div
          data-rel={rel}
          className={`tree-row ${currentPath === rel ? 'active' : ''} ${dragOverDir === rel ? 'drag-over' : ''}`}
          onClick={go}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverDir(rel); }}
          onDragLeave={() => setDragOverDir(d => d === rel ? null : d)}
          onDrop={(e) => handleNativeDrop(e, rel)}
          style={{ paddingLeft: 8 + depth * 14 }}>
          <span className="arrow" onClick={(e) => { e.stopPropagation(); toggle(e); }}>{hasChildren ? (isOpen ? '▾' : '▸') : ''}</span>
          <span className="icon">{node && node.dirs.length > 0 ? '📁' : '📂'}</span>
          <span className="name" title={name}>{name}</span>
          {node && (node.imageCount > 0 || node.videoCount > 0) && (
            <span className="count">{node.imageCount > 0 ? `${node.imageCount}📷` : ''}{node.videoCount > 0 ? ` ${node.videoCount}🎬` : ''}</span>
          )}
        </div>
        {isOpen && hasChildren && (
          <div className="tree-children">
            {node.dirs.map(sub => (
              <TreeRow key={sub.rel} rel={sub.rel} name={sub.name} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    );
  };

  // 面包屑
  const crumbs = currentPath ? currentPath.split('/') : [];

  // 当前文件
  const previewable = files.filter(f => PREVIEW_EXTS.has(f.ext));

  return (
    <div className="gallery-layout">
      {/* 侧栏目录树 */}
      <div className={`sidebar ${dragRel ? 'drag-active' : ''}`}>
        {dragRel && <div className="sidebar-drop-hint">📥 拖到这里移动到目录</div>}
        <div className="sidebar-header">
          <span>🖼️</span>
          <span className="root-name" onClick={() => navigate('')} title={bindDir}>
            {bindDir ? bindDir.split('/').pop() : '相册'}
          </span>
        </div>
        <div className="tree">
          {SPECIAL_DIRS.map(s => (
            <div key={s.rel}
              data-rel={s.rel}
              className={`tree-row ${currentPath === s.rel ? 'active' : ''} ${dragOverDir === s.rel ? 'drag-over' : ''}`}
              style={{ paddingLeft: 16 }}
              onClick={() => navigate(s.rel)}
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverDir(s.rel); }}
              onDragLeave={() => setDragOverDir(d => d === s.rel ? null : d)}
              onDrop={(e) => handleNativeDrop(e, s.rel)}>
              <span className="arrow" />
              <span className="name">{s.name}</span>
            </div>
          ))}
          <div style={{ margin: '8px 8px', borderTop: '1px solid #26262e' }} />
          <TreeRow rel="" name={bindDir ? bindDir.split('/').pop() : '根目录'} depth={0} />
        </div>
      </div>

      {/* 主区域 */}
      <div className="main">
        <div className="topbar">
          <div className="breadcrumb">
            <span className="crumb" onClick={() => navigate('')}>🏠</span>
            {crumbs.map((c, i) => {
              const rel = crumbs.slice(0, i + 1).join('/');
              return (
                <React.Fragment key={i}>
                  <span className="sep">/</span>
                  <span className={`crumb ${i === crumbs.length - 1 ? 'current' : ''}`} onClick={() => navigate(rel)}>{c}</span>
                </React.Fragment>
              );
            })}
          </div>
          {searchMode && (
            <div className="search-bar">
              <input placeholder="🔮 语义搜索：输入英文关键词（如 skiing / paris / dog）…" value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') doSearch(1); }}
                style={inputStyle} />
              <span className="help-icon" title="提示：语义搜索仅支持英文关键词；输入中文将自动翻译为英文。如果搜索结果不好，请直接使用英文关键词，效果更佳！">?</span>
              {/^20\d{2}/.test(currentPath) && (<>
                <input type="date" value={searchFrom} onChange={e => setSearchFrom(e.target.value)} style={{ ...inputStyle, width: 140 }} title="开始日期（自动匹配当前目录年份，可手动改）" />
                <span style={{ color: '#666' }}>~</span>
                <input type="date" value={searchTo} onChange={e => setSearchTo(e.target.value)} style={{ ...inputStyle, width: 140 }} title="结束日期" />
              </>)}
              <button onClick={() => doSearch(1)} style={{ ...btnStyle, background: '#2a5a3c' }} disabled={searching}>
                {searching ? '搜索中…' : '🔮 语义搜索'}
              </button>
              <button onClick={() => { setSearchQuery(''); setSearchFrom(''); setSearchTo(''); }} style={btnStyle} title="清空搜索条件">🗑 清除</button>
              <button onClick={exitSearch} style={btnStyle}>✕ 退出</button>
            </div>
          )}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ color: '#888', fontSize: 13 }}>{searchMode ? `搜索: ${total} 个结果` : `${total} 个文件`}</span>
            <button onClick={() => { if (!searchMode) setSearchMode(true); }} style={btnStyle}>🔍 搜索</button>
            <button onClick={doMkdir} style={btnStyle}>📁 新建目录</button>
            <button onClick={() => setSelectionMode(m => !m)} style={{ ...btnStyle, background: selectionMode ? '#2a5a3c' : '#23232c' }}>
              {selectionMode ? `已选 ${selected.size} 个 ✓` : '☑ 多选'}
            </button>
            {selectionMode && (
              <button onClick={() => { setSelected(new Set()); setSelectionMode(false); }} style={btnStyle}>取消</button>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        {selectionMode && selected.size > 0 && (
          <div className="action-bar">
            <span style={{ color: '#ccc', fontSize: 13 }}>已选 {selected.size} 个</span>
            <button onClick={() => setShowMovePicker({ mode: 'move' })} style={btnStyle}>↗ 移动</button>
            <button onClick={() => setShowMovePicker({ mode: 'copy' })} style={btnStyle}>⧉ 复制</button>
            <button onClick={doDeleteSelected} style={{ ...btnStyle, background: '#5c2a2a', borderColor: '#7a3a3a' }}>🗑 删除</button>
            <button onClick={() => setShowMovePicker({ mode: 'newdir' })} style={btnStyle}>📁 存到新目录</button>
          </div>
        )}

        {/* 目标目录选择弹层 */}
        {showMovePicker && (
          <div className="picker-overlay" onClick={() => setShowMovePicker(null)}>
            <div className="picker" onClick={e => e.stopPropagation()}>
              <h3>{showMovePicker.mode === 'move' ? '移动到' : showMovePicker.mode === 'copy' ? '复制到' : '存入新目录'}</h3>
              {showMovePicker.mode === 'newdir' ? (
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <input id="newdir-input" placeholder="新目录名称" style={{ ...inputStyle, flex: 1 }}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        const name = e.target.value.trim();
                        if (!name) return;
                        const d = await postJSON(`${API}/mkdir`, { path: currentPath, name });
                        if (d.ok) {
                          if (selected.size) await (showMovePicker.mode === 'copy' ? doCopy(d.rel) : doMove(d.rel));
                          else showOk(`已创建「${name}」`);
                          setShowMovePicker(null);
                        } else showError(d);
                      }
                    }} />
                  <button onClick={async () => {
                    const input = document.getElementById('newdir-input');
                    const name = input.value.trim();
                    if (!name) return;
                    const d = await postJSON(`${API}/mkdir`, { path: currentPath, name });
                    if (d.ok) {
                      if (selected.size) await (showMovePicker.mode === 'copy' ? doCopy(d.rel) : doMove(d.rel));
                      setShowMovePicker(null);
                    } else showError(d);
                  }} style={btnStyle}>创建并{showMovePicker.mode === 'copy' ? '复制' : '移动'}</button>
                </div>
              ) : (
                <div style={{ maxHeight: 320, overflowY: 'auto', marginTop: 12 }}>
                  {['', ...Object.keys(tree).filter(k => k !== '')].map(rel => (
                    <div key={rel || 'root'} className="picker-row" onClick={async () => {
                      await (showMovePicker.mode === 'copy' ? doCopy(rel) : doMove(rel));
                      setShowMovePicker(null);
                    }}>
                      {rel ? rel : '📁 根目录'}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* toast */}
        {toast && (
          <div className={`toast ${toast.type}`}>{toast.msg}</div>
        )}

        {/* 删除确认弹层 */}
        {confirmDelete && (
          <div className="confirm-overlay" onClick={() => setConfirmDelete(null)}>
            <div className="confirm-dialog" onClick={e => e.stopPropagation()}>
              <h3>🗑 确认删除</h3>
              <p>确定要删除「{confirmDelete.name}」吗？</p>
              <p style={{ color: '#ff9a9a', fontSize: 12 }}>此操作将永久删除本地文件，无法撤销！</p>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
                <button onClick={() => setConfirmDelete(null)} style={btnStyle}>取消</button>
                <button onClick={() => doDeleteOne(confirmDelete.rel, confirmDelete.name)}
                  style={{ ...btnStyle, background: '#5c2a2a', borderColor: '#7a3a3a' }}>确定删除</button>
              </div>
            </div>
          </div>
        )}

        <div className="file-grid">
          {loading && <div className="loading">加载中…</div>}
          {!loading && files.length === 0 && (
            <div className="empty">
              {searchMode ? '没有找到匹配的照片，试试其他关键词或时间范围' : '此目录暂无文件'}
            </div>
          )}
          {!loading && files.map((f, i) => {
            const isSel = selected.has(f.rel);
            return (
            <div key={f.rel} className={`grid-item ${f.type} ${isSel ? 'selected' : ''}`}
              draggable
              onDragStart={(e) => handleDragStart(e, f.rel)}
              onClick={(e) => {
                if (selectionMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                  setSelectionMode(true);
                  setSelected(prev => {
                    const s2 = new Set(prev);
                    if (s2.has(f.rel)) s2.delete(f.rel); else s2.add(f.rel);
                    return s2;
                  });
                } else if (previewable.some(p => p.rel === f.rel)) {
                  const idx = previewable.findIndex(p => p.rel === f.rel);
                  setLightbox({ index: idx, files: previewable });
                }
              }}>
              {f.type === 'video' && (
                <img src={`${API}/thumb?path=${encodeURIComponent(f.rel)}`} alt={f.name} loading="lazy" />
              )}
              {f.type === 'image' && (
                <img src={`${API}/thumb?path=${encodeURIComponent(f.rel)}`} alt={f.name} loading="lazy"
                  onError={(e) => { e.target.style.display = 'none'; }} />
              )}
              {f.type === 'audio' && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontSize: 32 }}>🎵</div>
              )}
              {f.type === 'other' && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontSize: 32 }}>📄</div>
              )}
              <span className="filename">{f.name}</span>
              <span className="mtime-badge">{formatDate(f.mtime)}</span>
              {f.type === 'video' && <span className="type-badge">🎬</span>}
              {isSel && <span className="sel-badge">✓</span>}
            </div>
            );
          })}
          {loadingMore && <div className="loading">加载更多…</div>}
          {!loading && !hasMore && files.length > 0 && (
            <div className="empty" style={{ padding: 20 }}>— 已全部加载 ({total} 个) —</div>
          )}
        </div>
      </div>

      {/* 右侧预览面板（不遮挡左侧目录） */}
      {lightbox && (
        <div className="side-panel">
          <div className="panel-header">
            <span className="close" onClick={() => setLightbox(null)}>✕</span>
            <span className="panel-title">预览</span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                const item = lightbox.files[lightbox.index];
                if (item) setConfirmDelete({ rel: item.rel, name: item.name });
              }}
              style={{ ...btnStyle, background: '#5c2a2a', borderColor: '#7a3a3a', marginLeft: 'auto' }}>
              🗑 删除
            </button>
          </div>
          <div className="panel-body">
            {(() => {
              const item = lightbox.files[lightbox.index];
              if (!item) return null;
              return item.type === 'video'
                ? <div className="panel-video-wrap">
                    <video
                      src={`${API}/file?path=${encodeURIComponent(item.rel)}`}
                      controls autoPlay
                      onMouseDown={(e) => startManualDrag(e, item.rel)}
                      title="按住拖动可移动到左侧目录" />
                    <span className="panel-video-hint">🎬 按住视频画面拖动可移动到左侧目录</span>
                  </div>
                : <img
                    src={previewSrc(item.rel, item.name)}
                    alt={item.name}
                    draggable
                    onDragStart={(e) => handleDragStart(e, item.rel)}
                    title="拖动可移动到左侧目录" />;
            })()}
          </div>
          <div className="panel-footer">
            <span className="nav prev" onClick={() => setLightbox(l => ({ ...l, index: (l.index - 1 + l.files.length) % l.files.length }))}>‹ 上一张</span>
            <span className="caption">{lightbox.files[lightbox.index]?.name}</span>
            <span className="nav next" onClick={() => setLightbox(l => ({ ...l, index: (l.index + 1) % l.files.length }))}>下一张 ›</span>
          </div>
        </div>
      )}
    </div>
  );
}

const btnStyle = {
  background: '#23232c',
  color: '#eee',
  border: '1px solid #333',
  borderRadius: 6,
  padding: '6px 14px',
  cursor: 'pointer',
  fontSize: 13,
};
const inputStyle = {
  background: '#1c1c24',
  color: '#eee',
  border: '1px solid #333',
  borderRadius: 6,
  padding: '8px 12px',
  fontSize: 13,
  outline: 'none',
};

export default App;
