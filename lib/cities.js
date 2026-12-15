/**
 * City directory, English->Chinese query translator, and Dianping UI status/subscore translators.
 */

export const CITIES = [
  { id: 1, zh: "上海", en: "Shanghai", aliases: ["shanghai", "sh", "上海", "上海市"], country: "China" },
  { id: 2, zh: "北京", en: "Beijing", aliases: ["beijing", "bj", "peking", "北京", "北京市"], country: "China" },
  { id: 3, zh: "杭州", en: "Hangzhou", aliases: ["hangzhou", "hz", "杭州", "杭州市"], country: "China" },
  { id: 4, zh: "广州", en: "Guangzhou", aliases: ["guangzhou", "gz", "canton", "广州", "广州市"], country: "China" },
  { id: 5, zh: "南京", en: "Nanjing", aliases: ["nanjing", "nj", "南京", "南京市"], country: "China" },
  { id: 6, zh: "苏州", en: "Suzhou", aliases: ["suzhou", "sz", "苏州", "苏州市"], country: "China" },
  { id: 7, zh: "深圳", en: "Shenzhen", aliases: ["shenzhen", "szx", "深圳", "深圳市"], country: "China" },
  { id: 8, zh: "成都", en: "Chengdu", aliases: ["chengdu", "cd", "成都", "成都市"], country: "China" },
  { id: 9, zh: "重庆", en: "Chongqing", aliases: ["chongqing", "cq", "重庆", "重庆市"], country: "China" },
  { id: 10, zh: "天津", en: "Tianjin", aliases: ["tianjin", "tj", "天津", "天津市"], country: "China" },
  { id: 11, zh: "宁波", en: "Ningbo", aliases: ["ningbo", "宁波", "宁波市"], country: "China" },
  { id: 12, zh: "扬州", en: "Yangzhou", aliases: ["yangzhou", "扬州", "扬州市"], country: "China" },
  { id: 13, zh: "无锡", en: "Wuxi", aliases: ["wuxi", "无锡", "无锡市"], country: "China" },
  { id: 14, zh: "福州", en: "Fuzhou", aliases: ["fuzhou", "福州", "福州市"], country: "China" },
  { id: 15, zh: "厦门", en: "Xiamen", aliases: ["xiamen", "amoy", "厦门", "厦门市"], country: "China" },
  { id: 16, zh: "武汉", en: "Wuhan", aliases: ["wuhan", "wh", "武汉", "武汉市"], country: "China" },
  { id: 17, zh: "西安", en: "Xi'an", aliases: ["xian", "xi'an", "xi an", "西安", "西安市"], country: "China" },
  { id: 18, zh: "沈阳", en: "Shenyang", aliases: ["shenyang", "沈阳", "沈阳市"], country: "China" },
  { id: 19, zh: "大连", en: "Dalian", aliases: ["dalian", "大连", "大连市"], country: "China" },
  { id: 20, zh: "长沙", en: "Changsha", aliases: ["changsha", "cs", "长沙", "长沙市"], country: "China" },
  { id: 21, zh: "青岛", en: "Qingdao", aliases: ["qingdao", "tsingtao", "青岛", "青岛市"], country: "China" },
  { id: 22, zh: "济南", en: "Jinan", aliases: ["jinan", "济南", "济南市"], country: "China" },
  { id: null, zh: "昆明", en: "Kunming", aliases: ["kunming", "昆明", "昆明市"], country: "China" },
  { id: null, zh: "丽江", en: "Lijiang", aliases: ["lijiang", "丽江", "丽江市"], country: "China" },
  { id: null, zh: "大理", en: "Dali", aliases: ["dali", "大理", "大理市"], country: "China" },
  { id: null, zh: "三亚", en: "Sanya", aliases: ["sanya", "三亚", "三亚市"], country: "China" },
  { id: null, zh: "海口", en: "Haikou", aliases: ["haikou", "海口", "海口市"], country: "China" },
  { id: null, zh: "桂林", en: "Guilin", aliases: ["guilin", "桂林", "桂林市"], country: "China" },
  { id: null, zh: "哈尔滨", en: "Harbin", aliases: ["harbin", "哈尔滨", "哈尔滨市"], country: "China" },
  { id: null, zh: "郑州", en: "Zhengzhou", aliases: ["zhengzhou", "郑州", "郑州市"], country: "China" },
  { id: null, zh: "合肥", en: "Hefei", aliases: ["hefei", "合肥", "合肥市"], country: "China" },
  { id: null, zh: "珠海", en: "Zhuhai", aliases: ["zhuhai", "珠海", "珠海市"], country: "China" },
  { id: null, zh: "佛山", en: "Foshan", aliases: ["foshan", "佛山", "佛山市"], country: "China" },
  { id: null, zh: "东莞", en: "Dongguan", aliases: ["dongguan", "东莞", "东莞市"], country: "China" },
  { id: null, zh: "贵阳", en: "Guiyang", aliases: ["guiyang", "贵阳", "贵阳市"], country: "China" },
  { id: null, zh: "泉州", en: "Quanzhou", aliases: ["quanzhou", "泉州", "泉州市"], country: "China" },
  { id: null, zh: "洛阳", en: "Luoyang", aliases: ["luoyang", "洛阳", "洛阳市"], country: "China" },
  { id: null, zh: "香港", en: "Hong Kong", aliases: ["hong kong", "hongkong", "hk", "香港"], country: "Hong Kong" },
  { id: null, zh: "澳门", en: "Macau", aliases: ["macau", "macao", "mo", "澳门", "澳門"], country: "Macau" },
  { id: null, zh: "台北", en: "Taipei", aliases: ["taipei", "台北", "臺北"], country: "Taiwan" },
  { id: null, zh: "东京", en: "Tokyo", aliases: ["tokyo", "东京", "東京"], country: "Japan" },
  { id: null, zh: "大阪", en: "Osaka", aliases: ["osaka", "大阪"], country: "Japan" },
  { id: null, zh: "京都", en: "Kyoto", aliases: ["kyoto", "京都"], country: "Japan" },
  { id: null, zh: "首尔", en: "Seoul", aliases: ["seoul", "首尔", "首爾"], country: "South Korea" },
  { id: null, zh: "新加坡", en: "Singapore", aliases: ["singapore", "sg", "新加坡"], country: "Singapore" },
  { id: null, zh: "曼谷", en: "Bangkok", aliases: ["bangkok", "bkk", "曼谷"], country: "Thailand" },
  { id: null, zh: "悉尼", en: "Sydney", aliases: ["sydney", "syd", "悉尼"], country: "Australia" },
  { id: null, zh: "墨尔本", en: "Melbourne", aliases: ["melbourne", "mel", "墨尔本"], country: "Australia" },
  { id: null, zh: "伦敦", en: "London", aliases: ["london", "伦敦"], country: "UK" },
  { id: null, zh: "巴黎", en: "Paris", aliases: ["paris", "巴黎"], country: "France" },
  { id: null, zh: "纽约", en: "New York", aliases: ["new york", "nyc", "纽约"], country: "USA" },
];

const CITY_LOOKUP = new Map();
for (const city of CITIES) {
  if (city.id !== null) {
    CITY_LOOKUP.set(String(city.id), city);
  }
  CITY_LOOKUP.set(city.zh.toLowerCase(), city);
  CITY_LOOKUP.set(city.en.toLowerCase(), city);
  for (const alias of city.aliases) {
    CITY_LOOKUP.set(alias.toLowerCase(), city);
  }
}

/**
 * Resolve a city string (English, Pinyin, Chinese, or Dianping numeric ID).
 * Defaults to Shanghai when omitted. Unknown cities pass through cleanly with `id: null`
 * so Search API discovery still works for any city worldwide.
 *
 * @param {string | number | undefined | null} input
 * @returns {{ id: number | null, zh: string, en: string, country: string }}
 */
export function resolveCity(input) {
  if (input === undefined || input === null || String(input).trim() === "") {
    return { id: 1, zh: "上海", en: "Shanghai", country: "China" };
  }

  const raw = String(input).trim();
  const normalized = raw.toLowerCase();
  const found = CITY_LOOKUP.get(normalized);
  if (found) {
    return { id: found.id, zh: found.zh, en: found.en, country: found.country };
  }

  if (/^[1-9]\d*$/.test(normalized)) {
    return { id: Number(normalized), zh: "", en: `City ${normalized}`, country: "Unknown" };
  }

  return { id: null, zh: raw, en: raw, country: "Unknown" };
}

/**
 * Return the built-in supported city catalog.
 */
export function listCities() {
  return CITIES.map(({ id, zh, en, country }) => ({ id, zh, en, country }));
}

/**
 * Multi-word phrases checked before single-word terms.
 * Keys are lowercase English phrases; values are Chinese search keywords.
 */
export const ENGLISH_QUERY_MAP = new Map([
  // Food & dining
  ["hot pot", "火锅"],
  ["hotpot", "火锅"],
  ["sichuan hotpot", "四川火锅"],
  ["chongqing hotpot", "重庆火锅"],
  ["beef hotpot", "牛肉火锅"],
  ["chaoshan beef", "潮汕牛肉火锅"],
  ["dim sum", "早茶 广式茶点"],
  ["yum cha", "早茶"],
  ["peking duck", "北京烤鸭"],
  ["roast duck", "烤鸭"],
  ["soup dumplings", "小笼包"],
  ["xiaolongbao", "小笼包"],
  ["shengjian", "生煎"],
  ["shengjianbao", "生煎包"],
  ["dumplings", "饺子"],
  ["noodles", "面馆"],
  ["beef noodles", "牛肉面"],
  ["ramen", "拉面"],
  ["sushi", "寿司"],
  ["omakase", "omakase 日料"],
  ["japanese food", "日料"],
  ["izakaya", "居酒屋"],
  ["korean bbq", "韩式烤肉"],
  ["bbq", "烧烤 烤肉"],
  ["barbecue", "烧烤"],
  ["skewers", "串串 烧烤"],
  ["chuanr", "烤串"],
  ["sichuan", "川菜"],
  ["cantonese", "粤菜"],
  ["shanghainese", "本帮菜"],
  ["local food", "本帮菜 特色菜"],
  ["hunan", "湘菜"],
  ["yunnan", "云南菜"],
  ["xinjiang", "新疆菜"],
  ["seafood", "海鲜"],
  ["vegetarian", "素食"],
  ["vegan", "素食"],
  ["halal", "清真"],
  ["street food", "小吃"],
  ["night market", "夜市"],
  ["breakfast", "早餐"],
  ["brunch", "brunch 早午餐"],
  ["bistro", "bistro 小酒馆"],
  ["western", "西餐"],
  ["italian", "意餐 西餐"],
  ["pizza", "披萨"],
  ["burger", "汉堡"],
  ["steak", "牛排"],
  ["spicy", "辣 川菜 湘菜"],
  ["late night", "夜宵"],
  ["supper", "夜宵"],
  ["buffet", "自助餐"],

  // Drinks, cafes & desserts
  ["specialty coffee", "精品咖啡"],
  ["coffee shop", "咖啡"],
  ["coffee", "咖啡"],
  ["cafe", "咖啡馆"],
  ["bakery", "面包 烘焙"],
  ["pastry", "甜品 烘焙"],
  ["dessert", "甜品"],
  ["ice cream", "冰淇淋"],
  ["gelato", "意式冰淇淋 gelato"],
  ["bubble tea", "奶茶"],
  ["milk tea", "奶茶"],
  ["boba", "奶茶"],
  ["tea house", "茶馆 茶室"],
  ["teahouse", "茶馆"],
  ["cocktail bar", "鸡尾酒 酒吧"],
  ["cocktail", "鸡尾酒 酒吧"],
  ["craft beer", "精酿啤酒"],
  ["bar", "酒吧 清吧"],
  ["speakeasy", "清吧 酒吧"],

  // Shopping & lifestyle
  ["shopping mall", "商场 购物中心"],
  ["mall", "商场 购物中心"],
  ["department store", "百货 商场"],
  ["shopping", "购物 逛街"],
  ["boutique", "买手店"],
  ["select shop", "买手店"],
  ["vintage", "中古 复古店"],
  ["thrift", "中古 复古"],
  ["bookstore", "书店"],
  ["bookshop", "书店"],
  ["souvenir", "伴手礼 特产"],
  ["gift", "伴手礼"],
  ["supermarket", "超市"],
  ["grocery", "超市"],
  ["pharmacy", "药店"],

  // Wellness, entertainment & stays
  ["foot massage", "足疗 按摩"],
  ["head spa", "头疗 SPA"],
  ["massage", "按摩 足疗"],
  ["spa", "SPA 按摩"],
  ["sauna", "洗浴 汗蒸"],
  ["bathhouse", "洗浴中心"],
  ["hair salon", "美发 理发"],
  ["nail salon", "美甲"],
  ["nails", "美甲"],
  ["karaoke", "KTV"],
  ["ktv", "KTV"],
  ["escape room", "密室逃脱"],
  ["hotel", "酒店"],
  ["attraction", "景点"],
  ["museum", "博物馆"],
  ["park", "公园"],

  // Dianping rankings / awards
  ["must eat", "必吃榜"],
  ["must-eat", "必吃榜"],
  ["black pearl", "黑珍珠"],
  ["michelin", "米其林"],
  ["popular", "热门 排行榜"],
  ["top", "排行榜"],
]);

export const NEIGHBORHOOD_MAP = new Map([
  // Shanghai
  ["french concession", "法租界"],
  ["former french concession", "法租界"],
  ["ffc", "法租界"],
  ["jingan", "静安寺"],
  ["jing'an", "静安寺"],
  ["jing an", "静安寺"],
  ["xintiandi", "新天地"],
  ["the bund", "外滩"],
  ["bund", "外滩"],
  ["lujiazui", "陆家嘴"],
  ["nanjing road", "南京路"],
  ["people's square", "人民广场"],
  ["peoples square", "人民广场"],
  ["xuhui", "徐家汇"],
  ["xujiahui", "徐家汇"],
  ["tianzifang", "田子坊"],
  ["yuyuan", "豫园"],
  ["ankang", "安福路"],
  ["anfu road", "安福路"],
  ["wukang", "武康路"],
  ["huaihai", "淮海路"],
  ["changning", "长宁"],
  ["pudong", "浦东"],
  // Beijing
  ["sanlitun", "三里屯"],
  ["wangfujing", "王府井"],
  ["guomao", "国贸"],
  ["houhai", "后海"],
  ["nanluoguxiang", "南锣鼓巷"],
  ["chaoyang", "朝阳"],
  ["haidian", "海淀"],
  ["zhongguancun", "中关村"],
  ["dongcheng", "东城"],
  ["xicheng", "西城"],
  ["wudaokou", "五道口"],
  // Chengdu & Chongqing
  ["taikoo li", "太古里"],
  ["chunxi road", "春熙路"],
  ["chunxi", "春熙路"],
  ["kuanzhai", "宽窄巷子"],
  ["jiefangbei", "解放碑"],
  ["hongyadong", "洪崖洞"],
  ["guanyinqiao", "观音桥"],
  // Shenzhen & Guangzhou
  ["futian", "福田"],
  ["nanshan", "南山"],
  ["luohu", "罗湖"],
  ["shekou", "蛇口"],
  ["tianhe", "天河"],
  ["zhujiang new town", "珠江新城"],
  ["yuexiu", "越秀"],
  // Hangzhou & Xi'an
  ["west lake", "西湖"],
  ["xihu", "西湖"],
  ["bell tower", "钟楼"],
  ["muslim quarter", "回民街"],
]);

const STOP_WORDS = new Set([
  "best",
  "good",
  "great",
  "near",
  "in",
  "at",
  "for",
  "the",
  "a",
  "an",
  "with",
  "find",
  "search",
  "place",
  "places",
  "restaurant",
  "restaurants",
  "store",
  "stores",
  "shop",
  "shops",
  "food",
  "eat",
  "and",
  "or",
]);

const CATEGORY_HINTS = {
  food: "美食",
  restaurant: "美食",
  coffee: "咖啡",
  cafe: "咖啡",
  dessert: "甜品",
  drink: "饮品",
  bar: "酒吧",
  shopping: "购物",
  mall: "商场",
  massage: "按摩 足疗",
  spa: "SPA 按摩",
  beauty: "丽人",
  hotel: "酒店",
  attraction: "景点",
  entertainment: "休闲娱乐",
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function translatePhraseList(text, dictionary) {
  if (!text || typeof text !== "string") {
    return { translated: [], remainder: "" };
  }

  let working = text.trim();
  const translated = [];

  // Longest keys first so "peking duck" or "shopping mall" matches before single words.
  const sortedEntries = [...dictionary.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [en, zh] of sortedEntries) {
    const regex = new RegExp(`(^|[^a-z0-9])${escapeRegExp(en)}(?=$|[^a-z0-9])`, "gi");
    if (regex.test(working)) {
      translated.push(zh);
      working = working.replace(regex, "$1 ").replace(/\s+/g, " ").trim();
    }
  }

  return { translated, remainder: working };
}

/**
 * Convert an English/mixed query, category, and neighborhood into Chinese-friendly
 * search terms while preserving Chinese characters and brand names.
 *
 * @param {{ query?: string, category?: string, neighborhood?: string }} params
 * @returns {{ termsZh: string, neighborhoodZh: string, categoryZh: string, originalQuery: string }}
 */
export function buildChineseSearchTerms({ query = "", category = "", neighborhood = "" } = {}) {
  const originalQuery = String(query || "").trim();

  // Translate neighborhood if provided.
  let neighborhoodZh = "";
  if (neighborhood && String(neighborhood).trim()) {
    const nb = translatePhraseList(String(neighborhood).trim(), NEIGHBORHOOD_MAP);
    neighborhoodZh = [...nb.translated, nb.remainder].filter(Boolean).join(" ").trim();
  }

  // Translate category if provided.
  let categoryZh = "";
  if (category && String(category).trim()) {
    const catLower = String(category).trim().toLowerCase();
    categoryZh = CATEGORY_HINTS[catLower] || "";
    if (!categoryZh) {
      const catTrans = translatePhraseList(catLower, ENGLISH_QUERY_MAP);
      categoryZh = [...catTrans.translated, catTrans.remainder].filter(Boolean).join(" ").trim();
    }
  }

  // Check query for embedded neighborhood names too (e.g. "hotpot in french concession").
  const queryNb = translatePhraseList(originalQuery, NEIGHBORHOOD_MAP);
  if (!neighborhoodZh && queryNb.translated.length > 0) {
    neighborhoodZh = queryNb.translated.join(" ");
  }

  const queryTerms = translatePhraseList(queryNb.remainder, ENGLISH_QUERY_MAP);
  const leftoverTokens = queryTerms.remainder
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && !STOP_WORDS.has(t.toLowerCase()));

  const parts = [...queryTerms.translated];
  if (categoryZh && !parts.some((p) => p.includes(categoryZh))) {
    parts.push(categoryZh);
  }
  for (const token of leftoverTokens) {
    if (!parts.includes(token)) {
      parts.push(token);
    }
  }

  const deduped = [];
  for (const chunk of parts.join(" ").split(/\s+/)) {
    if (chunk && !deduped.includes(chunk)) {
      deduped.push(chunk);
    }
  }

  return {
    termsZh: deduped.join(" ").trim() || originalQuery,
    neighborhoodZh,
    categoryZh,
    originalQuery,
  };
}

const STATUS_TRANSLATIONS = new Map([
  ["营业中", "Open"],
  ["已关门", "Permanently Closed"],
  ["暂停营业", "Temporarily Closed"],
  ["休息中", "Closed (Outside Hours)"],
  ["尚未营业", "Not Open Yet"],
  ["装修中", "Under Renovation"],
]);

/**
 * Translate a Dianping Chinese business status string to English.
 *
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function translateStatus(raw) {
  const val = String(raw || "").trim();
  if (!val) return "Unknown";
  return STATUS_TRANSLATIONS.get(val) || val;
}

const SUBSCORE_KEY_MAP = new Map([
  ["口味", "taste"],
  ["环境", "ambiance"],
  ["服务", "service"],
  ["效果", "effectiveness"],
  ["技师", "staff"],
  ["性价比", "value"],
  ["设施", "facilities"],
  ["卫生", "cleanliness"],
  ["产品", "selection"],
]);

/**
 * Parse Dianping `scoreTextList` (e.g. `["口味:4.7", "环境:4.7", "服务:4.7"]`)
 * into structured English + raw values.
 *
 * @param {unknown} scoreTextList
 */
export function translateSubScores(scoreTextList) {
  if (!Array.isArray(scoreTextList)) {
    return null;
  }

  const raw = [];
  const english = {};

  for (const entry of scoreTextList) {
    const clean = String(entry || "").trim();
    if (!clean) continue;
    raw.push(clean);
    const match = clean.match(/^([^:：]+)[:：]\s*([0-9]+(?:\.[0-9]+)?)$/);
    if (match) {
      const labelZh = match[1].trim();
      const score = Number(match[2]);
      const enKey = SUBSCORE_KEY_MAP.get(labelZh) || labelZh;
      english[enKey] = score;
    }
  }

  if (raw.length === 0) return null;
  return { raw, ...english };
}
