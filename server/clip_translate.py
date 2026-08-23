# 相册语义搜索中文查询 → 英文翻译映射表
# CLIP ViT-B-32 是英文预训练模型，中文查询嵌入失效（实测「狗」搜不到，「dog」第3名命中）
# 本表覆盖相册场景常见主题词；未命中词原样透传
# 用法：gallery server 的 /api/semantic-search 收到中文 q 时，查表翻译后传给 CLIP

TRANSLATION_MAP = {
    # 动物
    '狗': 'dog', '小狗': 'puppy dog', '宠物狗': 'pet dog', '狗狗': 'dog',
    '猫': 'cat', '小猫': 'kitten cat', '宠物': 'pet',
    '动物': 'animal', '马': 'horse', '牛': 'cow', '羊': 'sheep', '鸟': 'bird',
    '兔子': 'rabbit', '鸡': 'chicken', '鱼': 'fish',
    # 自然/风景
    '山': 'mountain', '雪山': 'snow mountain', '雪': 'snow', '雪地': 'snow ground',
    '滑雪': 'skiing', '滑雪场': 'ski resort', '海': 'sea', '海边': 'seaside beach',
    '沙滩': 'beach sand', '大海': 'ocean sea', '湖': 'lake', '河': 'river',
    '森林': 'forest', '树': 'tree', '花': 'flower', '草原': 'grassland',
    '日落': 'sunset', '日出': 'sunrise', '夜景': 'night view', '星空': 'starry sky',
    '云': 'cloud', '彩虹': 'rainbow', '瀑布': 'waterfall',
    # 城市/建筑
    '城市': 'city', '街道': 'street', '建筑': 'building', '高楼': 'skyscraper',
    '桥': 'bridge', '塔': 'tower', '寺庙': 'temple', '教堂': 'church',
    '宫殿': 'palace', '城堡': 'castle', '埃菲尔铁塔': 'eiffel tower', '铁塔': 'eiffel tower',
    '长城': 'great wall', '故宫': 'forbidden city', '胡同': 'hutong alley',
    # 人物/活动
    '人像': 'portrait', '人': 'person', '合影': 'group photo', '朋友': 'friends',
    '家人': 'family', '小孩': 'child kid', '孩子': 'child', '婴儿': 'baby',
    '自拍': 'selfie', '背影': 'back view', '婚礼': 'wedding', '庆祝': 'celebration party',
    '生日': 'birthday party', '吃饭': 'eating meal', '美食': 'food delicious',
    '食物': 'food', '餐桌': 'dining table', '咖啡': 'coffee', '喝酒': 'drinking wine',
    '烧烤': 'barbecue grill', '火锅': 'hot pot', '滑雪板': 'snowboard',
    # 交通
    '车': 'car vehicle', '汽车': 'car', '火车': 'train', '飞机': 'airplane',
    '地铁': 'subway metro', '自行车': 'bicycle', '摩托车': 'motorcycle',
    # 其他
    '夜景': 'night city lights', '灯光': 'lights', '烟花': 'fireworks',
    '雪景': 'snow scenery', '冬天': 'winter', '夏天': 'summer', '春天': 'spring',
    '秋天': 'autumn fall', '天空': 'sky', '蓝天': 'blue sky',
    '雪人': 'snowman', '冰': 'ice', '雾': 'fog mist', '雨': 'rain',
    '温泉': 'hot spring', '缆车': 'cable car gondola', '索道': 'cableway',
    # 城市/地名
    '巴黎': 'paris', '威尼斯': 'venice', '东京': 'tokyo', '北京': 'beijing',
    '上海': 'shanghai', '曼谷': 'bangkok', '清迈': 'chiang mai', '普吉': 'phuket',
    '尼斯': 'nice france', '戛纳': 'cannes', '日内瓦': 'geneva', '崇礼': 'chongli ski',
    '阿尔卑斯': 'alps', '安纳西': 'annecy', '霞慕尼': 'chamonix', '盛冈': 'morioka',
    '八幡平': 'hachimantai', '晴海': 'harumi', '张北': 'zhangbei',
    # 补充：人物/表情/动作
    '笑': 'smile laughing', '开心': 'happy', '旅游': 'travel tourism',
    '旅行': 'travel trip', '度假': 'vacation', '登山': 'hiking climbing',
    '徒步': 'hiking', '露营': 'camping', '野餐': 'picnic', '游泳': 'swimming',
    '划船': 'boating', '潜水': 'diving snorkeling', '博物馆': 'museum',
    '演唱会': 'concert', '超市': 'supermarket', '商场': 'shopping mall',
    '购物': 'shopping', '火锅': 'hot pot', '烧烤': 'barbecue', '面条': 'noodles',
    '米饭': 'rice', '蛋糕': 'cake', '甜点': 'dessert', '水果': 'fruit',
    '早餐': 'breakfast', '午餐': 'lunch', '晚餐': 'dinner', '啤酒': 'beer',
    '红酒': 'red wine', '茶': 'tea', '奶茶': 'milk tea',
    '单板滑雪': 'snowboarding', '滑雪服': 'ski wear', '雪镜': 'ski goggles',
    '头盔': 'helmet', '雪道': 'ski slope', '雪场': 'ski resort', '雪具': 'ski equipment',
    '客厅': 'living room', '卧室': 'bedroom', '厨房': 'kitchen', '阳台': 'balcony',
    '办公室': 'office', '教室': 'classroom', '校园': 'campus school',
    '地铁站': 'subway station', '火车站': 'train station', '机场': 'airport',
    '公园': 'park', '广场': 'square plaza', '老街': 'old street', '古镇': 'ancient town',
    '码头': 'pier harbor', '港口': 'harbor', '岛屿': 'island', '瀑布': 'waterfall',
    '峡谷': 'canyon', '洞穴': 'cave', '冰川': 'glacier', '雪地摩托': 'snowmobile',
    '冰雕': 'ice sculpture', '灯会': 'lantern festival', '灯笼': 'lantern',
    '圣诞': 'christmas', '新年': 'new year', '烟花': 'fireworks',
}

def translate_query(q):
    """查询翻译：整句匹配优先，否则逐词替换；全英文透传"""
    q = q.strip()
    if not q:
        return q
    # 全英文 → 透传
    if q.replace(' ', '').isascii() and not any('\u4e00' <= c <= '\u9fff' for c in q):
        return q
    # 整句直接命中映射
    if q in TRANSLATION_MAP:
        return TRANSLATION_MAP[q]
    # 逐词替换（支持空格分隔的多词查询）
    words = q.split()
    translated = []
    for w in words:
        translated.append(TRANSLATION_MAP.get(w, w))
    out = ' '.join(translated)
    # 若仍全中文且无映射命中 → 原样返回（CLIP 尽力而为）
    return out if out != q else q
