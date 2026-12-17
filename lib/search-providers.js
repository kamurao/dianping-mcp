import {
  buildChineseSearchTerms,
  detectExplicitCityInTitle,
  isFoodOrDrinkQuery,
  isMustEatIntent,
  matchDishRankingSkus,
  resolveCity,
} from "./cities.js";
import { fetchDishRankingList, fetchMustEatList, parseCountToNumber } from "./dianping-lists.js";
import {
  extractShopId,
  fetchDianpingShopsBatch,
  isShopEnrichmentCoolingDown,
} from "./dianping-mobile.js";
import { buildPlaceLinks, isValidCoordinatePair } from "./geo.js";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SETUP_INSTRUCTIONS = [
  "Configure at least one free Search API key in your environment (or Vercel Project Settings -> Environment Variables):",
  "- SERPER_API_KEY (recommended: 2,500 free Google queries at https://serper.dev)",
  "- TAVILY_API_KEY (1,000 free queries/month at https://tavily.com)",
  "- BRAVE_API_KEY (free tier at https://brave.com/search/api/)",
  "- Optional: DIANPING_COOKIE (your Dianping Cookie header, though cloud IPs may trigger verification)",
  "Note: get_dianping_shop, compare_dianping_shops, and Must-Eat / dish-ranking lookups for major Chinese cities work even without a Search API key.",
].join("\n");

/**
 * Return configured search providers in priority order.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function getConfiguredProviders(env = process.env) {
  const available = [];
  const hasSerper = Boolean(env.SERPER_API_KEY?.trim());
  const hasTavily = Boolean(env.TAVILY_API_KEY?.trim());
  const hasBrave = Boolean(env.BRAVE_API_KEY?.trim());
  const hasCookie = Boolean(env.DIANPING_COOKIE?.trim());
  const preferCookie = env.DIANPING_PREFER_COOKIE === "1";

  if (preferCookie && hasCookie) available.push("dianping_cookie");
  if (hasSerper) available.push("serper");
  if (hasTavily) available.push("tavily");
  if (hasBrave) available.push("brave");
  if (!preferCookie && hasCookie) available.push("dianping_cookie");

  return {
    providers: available,
    hasSearchApi: hasSerper || hasTavily || hasBrave,
    hasDianpingCookie: hasCookie,
  };
}

/**
 * Clean messy Dianping SEO titles & parse rating, price, area, rank badge, and closed state
 * straight from a search hit so results stay clean even if live `/shop/<id>` enrichment is rate-limited.
 *
 * @param {{ title?: string, url?: string, snippet?: string }} hit
 * @param {string} shopId
 */
export function parseDianpingSearchHit(hit, shopId) {
  const rawTitle = String(hit?.title || "").replace(/\s+/g, " ").trim();
  const snippet = String(hit?.snippet || "").replace(/\s+/g, " ").trim();
  const explicitCityZh = detectExplicitCityInTitle(rawTitle);

  // Extract clean shop name from bracketed title, snippet `为您提供[...]`, or photo title.
  let name = "";
  const titleBracket = rawTitle.match(/【([^】]+)】/);
  const snippetBracket = snippet.match(/为您提供\[([^\]]+)\]/);
  if (titleBracket && titleBracket[1].trim() && titleBracket[1].trim() !== "大众点评") {
    name = titleBracket[1].trim();
  } else if (snippetBracket && snippetBracket[1].trim() && snippetBracket[1].trim() !== "大众点评") {
    name = snippetBracket[1].trim();
  } else {
    name = rawTitle
      .replace(/\s*[-–—|]\s*(?:\[undefined\]|大众点评网?|dianping\.com).*$/gi, "")
      .replace(/[-–—]\s*(?:商户官方图片|菜图片|价目表图片|图片|菜|环境|点评).*$/g, "")
      .replace(/\s*[-–—]\s*[^\s-]{2,18}团购.*$/g, "")
      .replace(/(?:电话_)?地址_价格_营业时间.*$/g, "")
      .replace(/^营业时间_.*$/g, "")
      .replace(/^[^-–—]+团购\s*[-–—]\s*/, "")
      .trim();
  }

  const hasGarbageTitle =
    !name ||
    /^(?:营业时间|地址_价格|电话_地址|null|undefined|大众点评)/i.test(name) ||
    name.includes("nullnull");

  if (!name) {
    name = `Shop ${shopId}`;
  }

  // Extract rating from snippet (e.g. `...... 4.7. ¥130/人`, `评分4.8分`, or `4.5分`)
  let rating = null;
  const ratingMatch = snippet.match(/(?:评分\s*|\.{2,}\s*|\s|^)([2-5]\.\d)(?=\s*\.?\s*(?:¥|￥|分|\s|$))/);
  if (ratingMatch) {
    const val = Number(ratingMatch[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 5) rating = val;
  }

  // Extract ¥/person (e.g. `¥130/人` or `人均¥55`)
  let avgPriceCny = null;
  let priceText = null;
  const priceMatch = snippet.match(/(?:[¥￥]\s*(\d{1,5})\s*\/\s*人|人均\s*[¥￥]?\s*(\d{1,5}))/);
  if (priceMatch) {
    avgPriceCny = Number(priceMatch[1] || priceMatch[2]);
    priceText = `¥${avgPriceCny}/人`;
  }

  // Extract neighborhood / business area
  let neighborhood = null;
  const areaMatch =
    `${rawTitle} ${snippet}`.match(/([^\s_，,。\[\]【】]{2,12}商圈)/) ||
    rawTitle.match(/营业时间_([^\s_，,。-]{2,12}?)(?:火锅|烤鸭|咖啡|早茶|粤菜|川菜|日料|拉面|按摩|足疗|商场|服装|团购)/);
  if (areaMatch && !/null|undefined/i.test(areaMatch[1])) {
    neighborhood = areaMatch[1].trim();
  }

  // Extract rank badge if present in snippet
  let rankBadge = null;
  const rankMatch = snippet.match(
    /([^\s.。，,]+?(?:人气榜|热门榜|好评榜|口味榜|环境榜|服务榜|回头客榜|菜品榜|必吃榜)(?:\s*[·•]\s*第\d+名)?)/
  );
  if (rankMatch) {
    rankBadge = rankMatch[1].trim();
  }

  // Extract photo count from snippet (e.g. `提供98043张` or `10万+`)
  let photoCount = null;
  let photoCountNum = 0;
  const photoMatch = snippet.match(/提供(\d+)张/) || snippet.match(/(\d+(?:\.\d+)?万\+?)/);
  if (photoMatch) {
    photoCount = photoMatch[1];
    photoCountNum = parseCountToNumber(photoCount);
  }

  const isClosed = /已关门|商户关门|暂停营业/.test(snippet);

  return {
    shopId,
    name,
    hasGarbageTitle,
    explicitCityZh,
    rating,
    avgPriceCny,
    priceText,
    neighborhood,
    rankBadge,
    photoCount,
    photoCountNum,
    isClosed,
    status: isClosed ? "Permanently Closed" : "Unknown",
    searchTitle: rawTitle,
    searchSnippet: snippet,
  };
}

function classifyGuideUrl(url) {
  if (/ranklist|rankinglist|musteat/i.test(url)) return "ranking_list";
  if (/dishes\/list/i.test(url)) return "popular_dish_ranking";
  if (/discovery/i.test(url)) return "guide_post";
  if (/mylist/i.test(url)) return "curated_list";
  return "dianping_page";
}

function classifyRawHits(rawHits) {
  const shopsById = new Map();
  const guidesByUrl = new Map();
  const dishListsByKey = new Map();
  let rank = 1;

  for (const hit of rawHits) {
    const url = String(hit?.url || "").trim();
    const title = String(hit?.title || "").replace(/\s+/g, " ").trim();
    const snippet = String(hit?.snippet || "").replace(/\s+/g, " ").trim();
    if (!url || !/dianping\.com/i.test(url)) continue;

    // Detect `m.dianping.com/dishes/list/c<cityId>d<skuId>` official popularity ranking pages
    const dishListMatch = url.match(/\/dishes\/list\/c(\d+)d(\d+)/i);
    if (dishListMatch) {
      const cityId = Number(dishListMatch[1]);
      const skuId = dishListMatch[2];
      const key = `${cityId}:${skuId}`;
      if (!dishListsByKey.has(key)) {
        dishListsByKey.set(key, {
          cityId,
          skuId,
          title,
          url: url.replace(/^http:\/\//i, "https://"),
          snippet,
        });
      }
    }

    const shopId = extractShopId(url);
    if (shopId) {
      if (!shopsById.has(shopId)) {
        const parsed = parseDianpingSearchHit({ title, url, snippet }, shopId);
        shopsById.set(shopId, {
          ...parsed,
          searchRank: rank++,
          rawSearchUrl: url,
        });
      }
      continue;
    }

    // Keep non-shop Dianping guides / rankings / lists cleanly deduplicated.
    const normalized = url.replace(/^http:\/\//i, "https://");
    if (!guidesByUrl.has(normalized)) {
      guidesByUrl.set(normalized, {
        title: title || "Dianping Guide / Ranking",
        url: normalized,
        snippet,
        kind: classifyGuideUrl(normalized),
      });
    }
  }

  return {
    shops: [...shopsById.values()],
    guides: [...guidesByUrl.values()].slice(0, 10),
    dishLists: [...dishListsByKey.values()],
  };
}

async function runSerperQuery(queryStr, { apiKey, fetchImpl, page = 1 }) {
  const payload = { q: queryStr, num: 10, hl: "zh-cn" };
  if (page > 1) payload.page = page;

  const res = await fetchImpl("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Serper API error (${res.status}): ${text.slice(0, 160)}`);
  }

  const data = await res.json();
  const organic = Array.isArray(data?.organic) ? data.organic : [];
  return organic.map((item) => ({
    title: item?.title || "",
    url: item?.link || "",
    snippet: item?.snippet || "",
  }));
}

/**
 * Query Serper Google Places API (`google.serper.dev/places`) for unmasked street addresses,
 * exact GPS coordinates, and non-food/neighborhood coverage.
 */
async function searchViaSerperPlaces({ queryStr, isChina = true }, { apiKey, fetchImpl }) {
  const res = await fetchImpl("https://google.serper.dev/places", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q: queryStr,
      gl: isChina ? "cn" : "us",
      hl: isChina ? "zh-cn" : "en",
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    return [];
  }

  const data = await res.json();
  const places = Array.isArray(data?.places) ? data.places : [];
  return places
    .filter((p) => p?.title)
    .map((p) => {
      const lat = typeof p.latitude === "number" ? p.latitude : null;
      const lng = typeof p.longitude === "number" ? p.longitude : null;
      const validCoords = isValidCoordinatePair(lat, lng);
      return {
        title: String(p.title).trim(),
        address: String(p.address || "").trim() || null,
        category: String(p.category || "").trim() || null,
        rating: typeof p.rating === "number" && p.rating > 0 ? p.rating : null,
        ratingCount: typeof p.ratingCount === "number" && p.ratingCount > 0 ? p.ratingCount : null,
        phone: String(p.phoneNumber || "").trim() || null,
        website: String(p.website || "").trim() || null,
        coordinates: validCoords ? { lat, lng } : null,
      };
    });
}

async function searchViaSerper(
  { primaryQuery, secondaryQuery, rankingQuery, targetShopCount = 10 },
  { apiKey, fetchImpl }
) {
  const tasks = [runSerperQuery(primaryQuery, { apiKey, fetchImpl, page: 1 })];
  if (rankingQuery) {
    tasks.push(runSerperQuery(rankingQuery, { apiKey, fetchImpl, page: 1 }).catch(() => []));
  } else if (secondaryQuery) {
    tasks.push(runSerperQuery(secondaryQuery, { apiKey, fetchImpl, page: 1 }).catch(() => []));
  }

  const batches = await Promise.all(tasks);
  let combined = batches.flat();
  const classified = classifyRawHits(combined);

  // If we still need more shops (e.g. non-food or tight neighborhood), fetch page 2 or secondaryQuery.
  if (classified.shops.length < targetShopCount && classified.dishLists.length === 0) {
    const extraQuery = rankingQuery && secondaryQuery ? secondaryQuery : primaryQuery;
    const extraPage = rankingQuery && secondaryQuery ? 1 : 2;
    const extraHits = await runSerperQuery(extraQuery, { apiKey, fetchImpl, page: extraPage }).catch(() => []);
    combined = [...combined, ...extraHits];
  }

  return combined;
}

async function searchViaTavily({ queryStr }, { apiKey, fetchImpl }) {
  const res = await fetchImpl("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: queryStr,
      include_domains: ["dianping.com"],
      max_results: 20,
      search_depth: "basic",
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Tavily API error (${res.status}): ${text.slice(0, 160)}`);
  }

  const data = await res.json();
  const results = Array.isArray(data?.results) ? data.results : [];
  return results.map((item) => ({
    title: item?.title || "",
    url: item?.url || "",
    snippet: item?.content || "",
  }));
}

async function runBraveQuery(queryStr, { apiKey, fetchImpl }) {
  const endpoint = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(queryStr)}&count=20`;
  const res = await fetchImpl(endpoint, {
    method: "GET",
    headers: {
      "X-Subscription-Token": apiKey,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Brave Search API error (${res.status}): ${text.slice(0, 160)}`);
  }

  const data = await res.json();
  const results = Array.isArray(data?.web?.results) ? data.web.results : [];
  return results.map((item) => ({
    title: item?.title || "",
    url: item?.url || "",
    snippet: item?.description || "",
  }));
}

async function searchViaBrave({ primaryQuery, secondaryQuery }, { apiKey, fetchImpl }) {
  const firstHits = await runBraveQuery(primaryQuery, { apiKey, fetchImpl });
  const firstClassified = classifyRawHits(firstHits);
  if (firstClassified.shops.length >= 6 || !secondaryQuery) {
    return firstHits;
  }

  const secondHits = await runBraveQuery(secondaryQuery, { apiKey, fetchImpl });
  return [...firstHits, ...secondHits];
}

async function searchViaDianpingCookie({ city, keyword }, { cookie, fetchImpl }) {
  if (!city.id) {
    const err = new Error(
      `Direct DIANPING_COOKIE search requires a known Dianping city ID (not available for "${city.en || city.zh}").`
    );
    err.code = "unsupported_city_id";
    throw err;
  }

  const targetUrl = `https://www.dianping.com/search/keyword/${city.id}/0_${encodeURIComponent(keyword)}`;
  const res = await fetchImpl(targetUrl, {
    method: "GET",
    redirect: "manual",
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Referer: "https://www.dianping.com/",
      Cookie: cookie,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers?.get?.("location") || "";
    const err = new Error(`Dianping redirected direct search (${res.status} -> ${loc.split("?")[0] || "login/verify"})`);
    err.code = "cookie_blocked";
    throw err;
  }

  if (res.status === 403) {
    const err = new Error("Dianping blocked direct search with HTTP 403");
    err.code = "cookie_blocked";
    throw err;
  }

  if (!res.ok) {
    throw new Error(`Dianping direct search returned HTTP ${res.status}`);
  }

  const html = await res.text();
  const lower = html.toLowerCase();
  if (
    lower.includes("verify.meituan.com") ||
    lower.includes("spiderindefence") ||
    lower.includes("account.dianping.com/pclogin") ||
    lower.includes("captcha")
  ) {
    const err = new Error("Dianping direct search requested login or verification (cookie expired or cloud IP challenged)");
    err.code = "cookie_blocked";
    throw err;
  }

  const hits = [];
  const seen = new Set();
  const shopRegex = /\/shop\/([A-Za-z0-9_-]{5,})/g;
  let match;
  while ((match = shopRegex.exec(html)) !== null) {
    const shopId = match[1];
    if (seen.has(shopId)) continue;
    seen.add(shopId);

    const window = html.slice(Math.max(0, match.index - 400), match.index + 1000);
    const titleMatch = window.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const title = titleMatch
      ? titleMatch[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
      : `Shop ${shopId}`;
    hits.push({
      title,
      url: `https://www.dianping.com/shop/${shopId}`,
      snippet: "",
    });
    if (hits.length >= 20) break;
  }

  return hits;
}

/**
 * Check whether a discovered `m.dianping.com/dishes/list/...` page title actually matches
 * the user's Chinese search keywords (prevents Google fuzzy matches like `吐司`, `炒饭`,
 * or `兰州拉面` sneaking into a `火锅` or `日式拉面` search).
 */
export function isRelevantDishListTitle(listTitle, termsZh, originalQuery = "") {
  if (!listTitle) return false;
  const cleanTitle = listTitle.replace(/人气商户排行.*$/, "").trim();
  const combinedInput = `${termsZh || ""} ${originalQuery || ""}`.toLowerCase();

  // Prevent Japanese ramen queries from falsely expanding Lanzhou/Chinese beef noodle lists.
  const wantsJapaneseRamen =
    (combinedInput.includes("日式拉面") || /\bramen\b/i.test(combinedInput)) &&
    !/(?:lanzhou|beef|兰州|牛肉|清真)/i.test(combinedInput);
  if (wantsJapaneseRamen && /(?:兰州|牛肉面|牛肉拉面|清真|担担面|刀削面|牛杂面)/.test(cleanTitle)) {
    return false;
  }

  // Prevent generic hotpot queries from expanding unrelated `火锅鸡` unless chicken was requested.
  if (combinedInput.includes("火锅") && !/(?:鸡|chicken)/i.test(combinedInput) && cleanTitle.includes("火锅鸡")) {
    return false;
  }

  const tokens = `${termsZh || ""} ${originalQuery || ""}`
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return false;
  return tokens.some((tok) => {
    if (cleanTitle.toLowerCase().includes(tok.toLowerCase())) return true;
    // Allow 2-char CJK suffix match ONLY when the token is not a style-qualified phrase
    // like 日式拉面 / 韩式烤肉 / 广式茶点 / 四川火锅 / 重庆火锅.
    const isStyleQualified = /^(?:日式|韩式|广式|港式|台式|泰式|意式|法式|美式|四川|重庆|北京|潮汕|兰州)/.test(tok);
    if (!isStyleQualified && /[\u4e00-\u9fff]{2,}/.test(tok) && cleanTitle.includes(tok.slice(-2))) {
      return true;
    }
    return false;
  });
}

function normalizeNameKey(name) {
  return String(name || "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\s·•・\-_.,'"!！?？]/g, "")
    .toLowerCase()
    .trim();
}

function namesLikelyMatch(nameA, nameB) {
  const a = normalizeNameKey(nameA);
  const b = normalizeNameKey(nameB);
  if (!a || !b) return false;
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const hasCjk = /[\u4e00-\u9fff]/.test(a) && /[\u4e00-\u9fff]/.test(b);
  if (hasCjk && minLen >= 3 && (a.includes(b) || b.includes(a))) return true;
  if (!hasCjk && minLen >= 6 && (a.includes(b) || b.includes(a))) return true;
  return false;
}

function mergeShopRecord(base, incoming) {
  if (!base) return incoming;
  if (!incoming || incoming.error) return base;

  const mergedDishes = [];
  const seenDishes = new Set();
  for (const d of [...(incoming.topDishes || []), ...(base.topDishes || [])]) {
    if (!d?.name || seenDishes.has(d.name)) continue;
    seenDishes.add(d.name);
    mergedDishes.push(d);
  }

  const mergedHighlights = [...new Set([...(base.highlights || []), ...(incoming.highlights || [])])];

  return {
    ...base,
    ...incoming,
    shopId: base.shopId || incoming.shopId,
    numericId: incoming.numericId || base.numericId || null,
    shopUuid: incoming.shopUuid || base.shopUuid || null,
    name: incoming.name && !incoming.hasGarbageTitle ? incoming.name : base.name,
    baseName: incoming.baseName || base.baseName,
    branchName: incoming.branchName || base.branchName || null,
    altName: incoming.altName || base.altName || null,
    category: incoming.category || base.category || null,
    neighborhood: incoming.neighborhood || base.neighborhood || null,
    cityId: incoming.cityId ?? base.cityId ?? null,
    cityName: incoming.cityName || base.cityName || null,
    rating: incoming.rating ?? base.rating ?? null,
    subScores: incoming.subScores || base.subScores || null,
    avgPriceCny: incoming.avgPriceCny ?? base.avgPriceCny ?? null,
    priceBandCny: incoming.avgPriceCny ? null : incoming.priceBandCny || base.priceBandCny || null,
    priceText: incoming.avgPriceCny ? incoming.priceText : incoming.priceText || base.priceText || null,
    status: incoming.status && incoming.status !== "Unknown" ? incoming.status : base.status || "Unknown",
    statusZh: incoming.statusZh || base.statusZh || null,
    statusNote: incoming.statusNote || base.statusNote || null,
    isClosed: Boolean(incoming.isClosed || base.isClosed),
    openingHours: incoming.openingHours || base.openingHours || null,
    address: incoming.address || base.address || null,
    addressMasked: incoming.address ? Boolean(incoming.addressMasked) : Boolean(base.addressMasked),
    unmaskedAddress: incoming.unmaskedAddress || base.unmaskedAddress || null,
    rankBadge: incoming.rankBadge || base.rankBadge || null,
    dishRank: base.dishRank ?? incoming.dishRank ?? null,
    mustEat: Boolean(base.mustEat || incoming.mustEat),
    blackPearl: Boolean(base.blackPearl || incoming.blackPearl),
    favorCount: base.favorCount || incoming.favorCount || null,
    favorCountNum: Math.max(base.favorCountNum || 0, incoming.favorCountNum || 0),
    photoCount: incoming.photoCount || base.photoCount || null,
    photoCountNum: Math.max(base.photoCountNum || 0, incoming.photoCountNum || 0),
    coverImage: incoming.coverImage || base.coverImage || null,
    topDishes: mergedDishes.slice(0, 15),
    highlights: mergedHighlights.slice(0, 5),
    nearLandmarks: incoming.nearLandmarks || base.nearLandmarks || null,
    coordinates: incoming.coordinates || base.coordinates || null,
    links: { ...(base.links || {}), ...(incoming.links || {}) },
    searchRank: Math.min(base.searchRank ?? 999, incoming.searchRank ?? 999),
    searchSnippet: base.searchSnippet || incoming.searchSnippet || null,
    dataSource:
      incoming.dataSource === "dianping_live"
        ? base.dataSource === "dianping_dish_ranking" || base.dataSource === "dianping_must_eat"
          ? `${base.dataSource}+live`
          : "dianping_live"
        : base.dataSource || incoming.dataSource,
  };
}

function crossEnrichWithGooglePlaces(dianpingPlaces, googlePlaces, cityInfo) {
  const matchedGoogleIndices = new Set();

  const enriched = dianpingPlaces.map((dp) => {
    const idx = googlePlaces.findIndex((gp, i) => !matchedGoogleIndices.has(i) && namesLikelyMatch(dp.name, gp.title));
    if (idx === -1) return dp;

    matchedGoogleIndices.add(idx);
    const gp = googlePlaces[idx];
    const next = { ...dp };

    if (gp.address && (!dp.address || dp.addressMasked)) {
      next.unmaskedAddress = gp.address;
    }
    if (!dp.coordinates && gp.coordinates) {
      next.coordinates = { gcj02: null, wgs84: gp.coordinates };
      next.links = {
        ...(dp.links || {}),
        googleMaps: `https://www.google.com/maps/search/?api=1&query=${gp.coordinates.lat.toFixed(6)},${gp.coordinates.lng.toFixed(6)}`,
        appleMaps:
          dp.links?.appleMaps ||
          `https://maps.apple.com/?ll=${gp.coordinates.lat},${gp.coordinates.lng}&q=${encodeURIComponent(dp.name)}`,
      };
    }
    if (gp.phone && !dp.phone) next.phone = gp.phone;
    if (gp.rating) next.googleRating = gp.rating;
    if (gp.ratingCount) next.googleReviewCount = gp.ratingCount;
    return next;
  });

  const cityNamesLower = new Set(
    [cityInfo.en, cityInfo.zh].filter(Boolean).map((s) => s.toLowerCase())
  );

  const supplemental = googlePlaces
    .filter((gp, i) => {
      if (matchedGoogleIndices.has(i)) return false;
      const lowerTitle = String(gp.title || "").trim().toLowerCase();
      if (!lowerTitle || cityNamesLower.has(lowerTitle)) return false;
      if (!gp.address && !gp.category) return false;
      if (!gp.category && /(?:french concession|旧址|法租界|商圈)$/i.test(gp.title || "")) return false;
      return true;
    })
    .map((gp, idx) => {
      const coords = gp.coordinates;
      const safeName = encodeURIComponent(gp.title);
      const links = {
        dianpingSearch: `https://www.dianping.com/search/keyword/${cityInfo.id || 1}/0_${encodeURIComponent(gp.title)}`,
      };
      if (coords) {
        links.googleMaps = `https://www.google.com/maps/search/?api=1&query=${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}`;
        links.appleMaps = `https://maps.apple.com/?ll=${coords.lat},${coords.lng}&q=${safeName}`;
        links.amap = `https://uri.amap.com/marker?position=${coords.lng},${coords.lat}&name=${safeName}`;
      }

      return {
        shopId: null,
        name: gp.title,
        baseName: gp.title,
        branchName: null,
        category: gp.category,
        neighborhood: null,
        cityId: cityInfo.id,
        cityName: cityInfo.zh ? `${cityInfo.en} (${cityInfo.zh})` : cityInfo.en,
        rating: null,
        googleRating: gp.rating,
        googleReviewCount: gp.ratingCount,
        subScores: null,
        avgPriceCny: null,
        priceBandCny: null,
        priceText: null,
        status: "Listed (Google Places)",
        statusZh: null,
        isClosed: false,
        openingHours: null,
        address: gp.address,
        unmaskedAddress: gp.address,
        addressMasked: false,
        phone: gp.phone,
        rankBadge: null,
        mustEat: false,
        blackPearl: false,
        topDishes: [],
        highlights: [],
        coordinates: coords ? { gcj02: null, wgs84: coords } : null,
        links,
        searchRank: 100 + idx,
        dataSource: "google_places",
        fetchedAt: new Date().toISOString(),
      };
    });

  return { enriched, supplemental };
}

const NEIGHBORHOOD_SUBDISTRICTS = {
  法租界: [
    "法租界",
    "武康路",
    "安福路",
    "永康路",
    "淮海",
    "陕西南路",
    "衡山路",
    "复兴",
    "巨鹿路",
    "富民路",
    "长乐路",
    "五原路",
    "乌鲁木齐",
    "建国西路",
    "嘉善路",
    "思南",
    "太原路",
    "新乐路",
    "襄阳",
    "瑞金",
    "打浦桥",
    "徐汇",
  ],
  静安寺: ["静安寺", "静安", "愚园路", "南京西路", "胶州路", "常熟路"],
  外滩: ["外滩", "南京东路", "豫园", "人民广场", "黄浦"],
  新天地: ["新天地", "淮海", "马当路", "太平桥"],
  三里屯: ["三里屯", "工体", "太古里", "朝阳公园"],
  太古里: ["太古里", "春熙路", "晶融汇", "东大街", "ifs"],
};

function matchesNeighborhood(place, neighborhoodZh) {
  if (!neighborhoodZh) return false;
  const target = neighborhoodZh.replace(/商圈$/, "").trim();
  if (!target) return false;
  const haystack = `${place.neighborhood || ""} ${place.name || ""} ${place.address || ""} ${place.unmaskedAddress || ""} ${place.searchSnippet || ""}`.toLowerCase();
  const aliases = NEIGHBORHOOD_SUBDISTRICTS[target];
  if (aliases) {
    return aliases.some((a) => haystack.includes(a.toLowerCase()));
  }
  return haystack.includes(target.toLowerCase());
}

/**
 * Compute composite Dianping relevance + quality score so iconic high-rated venues
 * and neighborhood matches rank above obscure SEO stubs.
 */
function computeQualityScore(place, neighborhoodZh = "") {
  let score = 0;

  // Source quality baseline
  if (place.dataSource?.startsWith("dianping_must_eat")) score += 45;
  else if (place.dataSource?.startsWith("dianping_dish_ranking")) score += 38;
  else if (place.dataSource === "dianping_live") score += 26;
  else if (place.dataSource === "dianping_search_snippet") score += 10;
  else if (place.dataSource === "google_places") score -= 10;

  // Official honors & dish list position
  if (place.mustEat) score += 22;
  if (place.blackPearl) score += 24;
  if (place.rankBadge) score += 12;
  if (typeof place.dishRank === "number" && place.dishRank >= 1) {
    score += Math.max(0, 18 - place.dishRank);
  }

  // Exact neighborhood match when user requested a neighborhood
  if (neighborhoodZh && matchesNeighborhood(place, neighborhoodZh)) {
    score += 32;
  }

  // Rating signal (Dianping primary, Google secondary)
  const r = typeof place.rating === "number" ? place.rating : null;
  if (r !== null) {
    score += (r - 3.5) * 18;
    if (r >= 4.6) score += 6;
    if (r < 3.8) score -= 12;
  } else if (typeof place.googleRating === "number") {
    score += (place.googleRating - 3.5) * 8;
  } else {
    score -= 10;
  }

  // Popularity signal (log-scaled saves / photos / dish votes)
  const pop =
    (place.favorCountNum || 0) +
    (place.photoCountNum || 0) * 2 +
    (place.topDishes?.[0]?.recommendCount || 0) * 8;
  if (pop > 0) {
    score += Math.min(22, Math.log10(pop + 1) * 4);
  }

  // Mild preference for higher search rank
  if (typeof place.searchRank === "number" && place.searchRank < 50) {
    score += Math.max(0, 10 - place.searchRank * 0.5);
  }

  // Penalize sparse stubs with garbage titles
  if (place.hasGarbageTitle) score -= 40;

  return score;
}

function effectivePriceForSort(place) {
  if (typeof place.avgPriceCny === "number" && place.avgPriceCny > 0) return place.avgPriceCny;
  if (Array.isArray(place.priceBandCny) && place.priceBandCny.length === 2) {
    return (place.priceBandCny[0] + place.priceBandCny[1]) / 2;
  }
  return null;
}

function sortPlaces(places, sortBy, neighborhoodZh = "") {
  const copy = [...places];
  copy.sort((a, b) => {
    if (sortBy === "rating") {
      const ra = typeof a.rating === "number" ? a.rating : typeof a.googleRating === "number" ? a.googleRating - 0.5 : -1;
      const rb = typeof b.rating === "number" ? b.rating : typeof b.googleRating === "number" ? b.googleRating - 0.5 : -1;
      if (rb !== ra) return rb - ra;
      return computeQualityScore(b, neighborhoodZh) - computeQualityScore(a, neighborhoodZh);
    }

    if (sortBy === "price_asc") {
      const pa = effectivePriceForSort(a) ?? Number.POSITIVE_INFINITY;
      const pb = effectivePriceForSort(b) ?? Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return computeQualityScore(b, neighborhoodZh) - computeQualityScore(a, neighborhoodZh);
    }

    if (sortBy === "price_desc") {
      const pa = effectivePriceForSort(a) ?? -1;
      const pb = effectivePriceForSort(b) ?? -1;
      if (pb !== pa) return pb - pa;
      return computeQualityScore(b, neighborhoodZh) - computeQualityScore(a, neighborhoodZh);
    }

    // Default: composite Dianping quality + relevance score.
    return computeQualityScore(b, neighborhoodZh) - computeQualityScore(a, neighborhoodZh);
  });
  return copy;
}

/**
 * Search Dianping places combining official zero-rate-limit Dianping dish rankings & Must-Eat lists,
 * multi-angle Search API discovery, strict city verification, gentle live `/shop/<id>` enrichment,
 * and Serper Places address unmasking & coverage.
 *
 * @param {{
 *   query: string,
 *   city?: string,
 *   neighborhood?: string,
 *   category?: string,
 *   limit?: number,
 *   sortBy?: "relevance" | "rating" | "price_asc" | "price_desc",
 *   includeClosed?: boolean,
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export async function searchDianpingPlaces({
  query,
  city = "Shanghai",
  neighborhood = "",
  category = "",
  limit = 10,
  sortBy = "relevance",
  includeClosed = false,
  env = process.env,
  fetchImpl = fetch,
}) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 10));
  const cityInfo = resolveCity(city);
  const terms = buildChineseSearchTerms({ query, category, neighborhood });
  const cityZh = cityInfo.zh || cityInfo.en;
  const searchLocationTerms = [cityZh, terms.neighborhoodZh, terms.termsZh]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const foodQuery = isFoodOrDrinkQuery(query, category, terms.termsZh);
  const mustEatQuery = isMustEatIntent(query, terms.termsZh);
  const matchedSkus = cityInfo.id ? matchDishRankingSkus(query, terms.termsZh) : [];

  const serperPrimaryQuery = `大众点评 ${searchLocationTerms} 营业时间`;
  const serperSecondaryQuery = `大众点评 ${searchLocationTerms} 商户`;
  const serperRankingQuery =
    foodQuery && matchedSkus.length === 0 && !mustEatQuery ? `大众点评 ${cityZh} ${terms.termsZh} 人气商户排行` : null;
  const primaryQuery = `site:dianping.com/shop ${searchLocationTerms}`;
  const secondaryQuery = `site:dianping.com ${searchLocationTerms}`;
  const tavilyQuery = `${searchLocationTerms} 大众点评`;
  const cookieKeyword = [terms.neighborhoodZh, terms.termsZh].filter(Boolean).join(" ").trim() || terms.originalQuery;

  const { providers } = getConfiguredProviders(env);
  const canUseDirectOfficialLists = Boolean(cityInfo.id && (matchedSkus.length > 0 || mustEatQuery));

  if (providers.length === 0 && !canUseDirectOfficialLists) {
    return {
      configured: false,
      query,
      translatedQuery: searchLocationTerms,
      city: cityInfo,
      providerUsed: null,
      sourcesUsed: [],
      warnings: [],
      count: 0,
      filteredClosedCount: 0,
      filteredWrongCityCount: 0,
      places: [],
      relatedGuides: [],
      error: "No search provider is configured yet.",
      setupInstructions: SETUP_INSTRUCTIONS,
    };
  }

  const warnings = [];
  const sourcesUsed = [];
  let providerUsed = null;
  let lastError = null;

  // Step A: Fetch official zero-rate-limit Dianping rankings (dish lists / Must-Eat) in parallel with search provider!
  const officialListPromises = [];
  if (cityInfo.id) {
    for (const sku of matchedSkus) {
      officialListPromises.push(
        fetchDishRankingList(cityInfo.id, sku.skuId, { fetchImpl })
          .then((res) => ({ kind: "dish_ranking", label: sku.label, res }))
          .catch(() => null)
      );
    }
    if (mustEatQuery) {
      officialListPromises.push(
        fetchMustEatList(cityInfo.id, { neighborhoodZh: terms.neighborhoodZh, fetchImpl })
          .then((res) => ({ kind: "must_eat", label: "必吃榜", res }))
          .catch(() => null)
      );
    }
  }

  // Step B: Search API / Cookie discovery (skip burning Serper credits only if no provider configured).
  const runSearchProvider = async () => {
    if (providers.length === 0) return { shops: [], guides: [], dishLists: [] };

    for (const provider of providers) {
      try {
        let rawHits = [];
        if (provider === "serper") {
          rawHits = await searchViaSerper(
            {
              primaryQuery: serperPrimaryQuery,
              secondaryQuery: serperSecondaryQuery,
              rankingQuery: serperRankingQuery,
              targetShopCount: safeLimit + 2,
            },
            { apiKey: env.SERPER_API_KEY.trim(), fetchImpl }
          );
        } else if (provider === "tavily") {
          rawHits = await searchViaTavily({ queryStr: tavilyQuery }, { apiKey: env.TAVILY_API_KEY.trim(), fetchImpl });
        } else if (provider === "brave") {
          rawHits = await searchViaBrave(
            { primaryQuery, secondaryQuery },
            { apiKey: env.BRAVE_API_KEY.trim(), fetchImpl }
          );
        } else if (provider === "dianping_cookie") {
          rawHits = await searchViaDianpingCookie(
            { city: cityInfo, keyword: cookieKeyword },
            { cookie: env.DIANPING_COOKIE.trim(), fetchImpl }
          );
        }

        const candidate = classifyRawHits(rawHits);
        providerUsed = provider;
        if (candidate.shops.length > 0 || candidate.guides.length > 0 || candidate.dishLists.length > 0) {
          return candidate;
        }
        warnings.push(`Provider "${provider}" returned 0 Dianping results; trying next provider if available.`);
      } catch (err) {
        lastError = err;
        warnings.push(`Provider "${provider}" failed: ${err?.message || "Unknown error"}`);
      }
    }
    return null;
  };

  // Optional parallel Serper Places call for non-food queries, neighborhood queries, or address unmasking.
  const hasCjkQuery = /[\u4e00-\u9fff]/.test(query || "");
  const placesQueryStr =
    hasCjkQuery || !cityInfo.en
      ? `${cityZh} ${terms.neighborhoodZh} ${terms.termsZh}`.replace(/\s+/g, " ").trim()
      : `${cityInfo.en} ${neighborhood || ""} ${query}`.replace(/\s+/g, " ").trim();
  const shouldUseSerperPlaces =
    Boolean(env.SERPER_API_KEY?.trim()) && (!foodQuery || Boolean(terms.neighborhoodZh) || matchedSkus.length === 0);
  const placesPromise = shouldUseSerperPlaces
    ? searchViaSerperPlaces(
        {
          queryStr: placesQueryStr,
          isChina: cityInfo.country === "China",
        },
        { apiKey: env.SERPER_API_KEY.trim(), fetchImpl }
      ).catch(() => [])
    : Promise.resolve([]);

  const [officialBatches, searchClassified, googlePlaces] = await Promise.all([
    Promise.all(officialListPromises),
    runSearchProvider(),
    placesPromise,
  ]);

  // Expand up to 2 relevant `dishes/list` pages dynamically discovered by Serper/Tavily/Brave!
  const dynamicDishBatches = [];
  if (searchClassified?.dishLists?.length > 0) {
    const seenSkus = new Set(matchedSkus.map((m) => m.skuId));
    const relevantLists = searchClassified.dishLists.filter((dl) => {
      if (seenSkus.has(dl.skuId)) return false;
      if (cityInfo.id && dl.cityId !== cityInfo.id) {
        // Only adapt to target city if the dish title actually matches the query!
        return isRelevantDishListTitle(dl.title, terms.termsZh, query);
      }
      return isRelevantDishListTitle(dl.title, terms.termsZh, query);
    });

    const toFetch = relevantLists.slice(0, 2);
    if (toFetch.length > 0) {
      const fetched = await Promise.all(
        toFetch.map((dl) =>
          fetchDishRankingList(cityInfo.id || dl.cityId, dl.skuId, { fetchImpl })
            .then((res) => ({ kind: "dish_ranking", label: dl.title, res }))
            .catch(() => null)
        )
      );
      dynamicDishBatches.push(...fetched);
    }
  }

  // Merge all Dianping shop candidates cleanly, deduplicating by shopId AND normalized shop name.
  const shopsById = new Map();
  let filteredClosedCount = 0;
  let filteredWrongCityCount = 0;

  for (const batch of [...officialBatches, ...dynamicDishBatches]) {
    if (!batch?.res?.shops?.length) continue;
    sourcesUsed.push(batch.kind);
    if (!providerUsed) providerUsed = `dianping_${batch.kind}`;
    for (const shop of batch.res.shops) {
      if (cityInfo.id && shop.cityId && shop.cityId !== cityInfo.id) {
        filteredWrongCityCount++;
        continue;
      }
      const existing = shopsById.get(shop.shopId);
      shopsById.set(shop.shopId, mergeShopRecord(existing, shop));
    }
  }

  if (searchClassified?.shops?.length) {
    sourcesUsed.push(providerUsed || "search");
    for (const hit of searchClassified.shops) {
      // Pre-filter obvious wrong-city hits before spending any `/shop/<id>` requests.
      if (hit.explicitCityZh && cityInfo.zh && hit.explicitCityZh !== cityInfo.zh) {
        filteredWrongCityCount++;
        continue;
      }
      if (hit.isClosed && !includeClosed) {
        filteredClosedCount++;
        continue;
      }

      const snippetRecord = {
        shopId: hit.shopId,
        numericId: /^\d+$/.test(hit.shopId) ? hit.shopId : null,
        name: hit.name,
        baseName: hit.name,
        hasGarbageTitle: hit.hasGarbageTitle,
        branchName: null,
        category: null,
        neighborhood: hit.neighborhood,
        cityId: null,
        cityName: null,
        rating: hit.rating,
        subScores: null,
        avgPriceCny: hit.avgPriceCny,
        priceBandCny: null,
        priceText: hit.priceText,
        status: hit.status,
        statusZh: null,
        isClosed: hit.isClosed,
        openingHours: null,
        address: null,
        addressMasked: false,
        rankBadge: hit.rankBadge,
        mustEat: Boolean(hit.rankBadge && hit.rankBadge.includes("必吃榜")),
        blackPearl: Boolean(hit.rankBadge && hit.rankBadge.includes("黑珍珠")),
        photoCount: hit.photoCount,
        photoCountNum: hit.photoCountNum,
        coverImage: null,
        topDishes: [],
        highlights: hit.searchSnippet && !hit.searchSnippet.startsWith("为您提供[") ? [hit.searchSnippet] : [],
        coordinates: null,
        links: buildPlaceLinks(hit.shopId, hit.name),
        searchRank: hit.searchRank,
        searchTitle: hit.searchTitle,
        searchSnippet: hit.searchSnippet,
        dataSource: "dianping_search_snippet",
      };

      const existing = shopsById.get(hit.shopId);
      shopsById.set(hit.shopId, mergeShopRecord(existing, snippetRecord));
    }
  }

  if (shopsById.size === 0 && !searchClassified && googlePlaces.length === 0) {
    return {
      configured: true,
      query,
      translatedQuery: searchLocationTerms,
      city: cityInfo,
      providerUsed: null,
      sourcesUsed,
      warnings,
      count: 0,
      filteredClosedCount,
      filteredWrongCityCount,
      places: [],
      relatedGuides: [],
      error: lastError?.message || "All configured search providers failed.",
    };
  }

  // Step D: Gentle, paced live `/shop/<id>` enrichment for up to 4 high-value shops (respecting cooldown).
  // Balance slots between top official ranking icons (to add hours, sub-scores, full dishes & GPS)
  // and search-snippet hits (to verify city, open status, and live ratings).
  const allCandidates = [...shopsById.values()];
  const snippetOnlyIds = allCandidates
    .filter((s) => s.dataSource === "dianping_search_snippet")
    .sort((a, b) => {
      if (terms.neighborhoodZh) {
        const ma = matchesNeighborhood(a, terms.neighborhoodZh) ? 1 : 0;
        const mb = matchesNeighborhood(b, terms.neighborhoodZh) ? 1 : 0;
        if (mb !== ma) return mb - ma;
      }
      return (a.searchRank ?? 999) - (b.searchRank ?? 999);
    })
    .map((s) => s.shopId);
  const officialTopIds = allCandidates
    .filter((s) => s.dataSource !== "dianping_search_snippet")
    .sort((a, b) => computeQualityScore(b, terms.neighborhoodZh) - computeQualityScore(a, terms.neighborhoodZh))
    .map((s) => s.shopId);

  const enrichBudget = isShopEnrichmentCoolingDown() ? 0 : 4;
  let idsToEnrich = [];
  if (enrichBudget > 0) {
    if (officialTopIds.length === 0) {
      idsToEnrich = snippetOnlyIds.slice(0, enrichBudget);
    } else if (snippetOnlyIds.length === 0) {
      idsToEnrich = officialTopIds.slice(0, enrichBudget);
    } else {
      const officialQuota = officialTopIds.length >= safeLimit ? 3 : 2;
      const pickedOfficial = officialTopIds.slice(0, officialQuota);
      const remaining = enrichBudget - pickedOfficial.length;
      const pickedSnippet = snippetOnlyIds.slice(0, remaining);
      idsToEnrich = [...pickedOfficial, ...pickedSnippet];
      if (idsToEnrich.length < enrichBudget) {
        const extraOfficial = officialTopIds.slice(pickedOfficial.length, pickedOfficial.length + (enrichBudget - idsToEnrich.length));
        idsToEnrich.push(...extraOfficial);
      }
    }
  }

  if (idsToEnrich.length > 0) {
    const liveBatch = await fetchDianpingShopsBatch(idsToEnrich, {
      concurrency: 2,
      staggerMs: 150,
      fetchImpl,
      respectCooldown: true,
    });

    let liveSuccess = 0;
    let rateLimited = false;
    for (const live of liveBatch) {
      if (!live) continue;
      if (live.error) {
        if (live.error === "verification_required" || live.error === "rate_limit_cooldown") {
          rateLimited = true;
        }
        continue;
      }
      liveSuccess++;
      const prev = shopsById.get(live.shopId);
      shopsById.set(live.shopId, mergeShopRecord(prev, live));
    }

    if (liveSuccess > 0) sourcesUsed.push("dianping_live");
    if (rateLimited) {
      warnings.push(
        "Dianping mobile shop endpoint temporarily rate-limited live detail fetches; used official Dianping ranking data and search metadata instead."
      );
    }
  }

  // Post-enrichment strict filtering (wrong city, closed, and garbage-only stubs).
  const filteredDianping = [];
  const seenNames = new Set();

  for (const place of shopsById.values()) {
    if (cityInfo.id && place.cityId && place.cityId !== cityInfo.id) {
      filteredWrongCityCount++;
      continue;
    }
    if (place.isClosed && !includeClosed) {
      filteredClosedCount++;
      continue;
    }
    if (place.hasGarbageTitle && !place.rating && !place.neighborhood && place.dataSource === "dianping_search_snippet") {
      continue;
    }

    const nameKey = normalizeNameKey(place.name);
    if (nameKey && seenNames.has(nameKey)) {
      continue;
    }
    if (nameKey) seenNames.add(nameKey);

    filteredDianping.push(place);
  }

  // Step E: Cross-enrich with Google Places (unmask addresses / coords) + supplement if count < safeLimit.
  let finalPool = filteredDianping;
  if (googlePlaces.length > 0) {
    const { enriched, supplemental } = crossEnrichWithGooglePlaces(filteredDianping, googlePlaces, cityInfo);
    finalPool = enriched;
    if (enriched.some((p) => p.unmaskedAddress || p.googleRating)) {
      sourcesUsed.push("google_places_enrichment");
    }
    if (finalPool.length < safeLimit && supplemental.length > 0) {
      const needed = safeLimit - finalPool.length;
      const toAdd = supplemental.filter((s) => !seenNames.has(normalizeNameKey(s.name))).slice(0, needed);
      if (toAdd.length > 0) {
        finalPool = [...finalPool, ...toAdd];
        sourcesUsed.push("google_places_supplement");
      }
    }
  }

  const sorted = sortPlaces(finalPool, sortBy, terms.neighborhoodZh).slice(0, safeLimit);

  return {
    configured: true,
    query,
    translatedQuery: searchLocationTerms,
    city: cityInfo,
    providerUsed,
    sourcesUsed: [...new Set(sourcesUsed)],
    warnings,
    count: sorted.length,
    totalDiscovered: shopsById.size,
    filteredClosedCount,
    filteredWrongCityCount,
    places: sorted,
    relatedGuides: searchClassified?.guides || [],
  };
}

/**
 * Search Dianping Must-Eat lists (必吃榜), dish popularity rankings, and city guides.
 * Works directly with Dianping's official Must-Eat & dish ranking pages for known Chinese cities
 * (even with zero Search API keys), and enriches with editorial guides when a Search API key is configured.
 *
 * @param {{
 *   city?: string,
 *   topic?: string,
 *   neighborhood?: string,
 *   limit?: number,
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export async function searchDianpingLists({
  city = "Shanghai",
  topic = "必吃榜",
  neighborhood = "",
  limit = 10,
  env = process.env,
  fetchImpl = fetch,
}) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 10));
  const cityInfo = resolveCity(city);
  const terms = buildChineseSearchTerms({ query: topic, neighborhood });
  const topicZh = terms.termsZh || "必吃榜";
  const cityZh = cityInfo.zh || cityInfo.en;

  const { providers } = getConfiguredProviders(env);
  const apiProviders = providers.filter((p) => p !== "dianping_cookie");
  const matchedSkus = cityInfo.id ? matchDishRankingSkus(topic, topicZh) : [];

  if (apiProviders.length === 0 && !cityInfo.id) {
    return {
      configured: providers.length > 0,
      city: cityInfo,
      topic,
      translatedTopic: `${cityZh} ${topicZh}`,
      providerUsed: null,
      listsAndGuides: [],
      featuredShops: [],
      error:
        "Searching Dianping lists for cities without a built-in Dianping city ID requires a Search API key (SERPER_API_KEY, TAVILY_API_KEY, or BRAVE_API_KEY).",
      setupInstructions: SETUP_INSTRUCTIONS,
    };
  }

  const warnings = [];
  const sourcesUsed = [];
  const featuredById = new Map();
  const listsAndGuides = [];
  let providerUsed = null;

  // 1. Direct official Dianping Must-Eat list + matching dish rankings (zero Serper credits!)
  const directTasks = [];
  if (cityInfo.id) {
    if (matchedSkus.length > 0) {
      for (const sku of matchedSkus) {
        directTasks.push(
          fetchDishRankingList(cityInfo.id, sku.skuId, { fetchImpl })
            .then((res) => ({ kind: "dish_ranking", label: sku.label, res }))
            .catch(() => null)
        );
      }
    }
    directTasks.push(
      fetchMustEatList(cityInfo.id, { neighborhoodZh: terms.neighborhoodZh, fetchImpl })
        .then((res) => ({ kind: "must_eat", label: "必吃榜", res }))
        .catch(() => null)
    );
  }

  // 2. Editorial guides & additional dish lists via Search API (when configured)
  const serperListQuery = `大众点评 ${cityZh} ${topicZh} 必吃榜 排行榜`;
  const listQuery = `site:dianping.com ${cityZh} ${topicZh} (必吃榜 OR 黑珍珠 OR 排行榜 OR 榜单 OR 攻略)`;
  const tavilyQuery = `${cityZh} ${topicZh} 大众点评 必吃榜 黑珍珠 排行榜`;

  const searchTask = (async () => {
    for (const provider of apiProviders) {
      try {
        let rawHits = [];
        if (provider === "serper") {
          rawHits = await runSerperQuery(serperListQuery, { apiKey: env.SERPER_API_KEY.trim(), fetchImpl });
        } else if (provider === "tavily") {
          rawHits = await searchViaTavily({ queryStr: tavilyQuery }, { apiKey: env.TAVILY_API_KEY.trim(), fetchImpl });
        } else if (provider === "brave") {
          rawHits = await runBraveQuery(listQuery, { apiKey: env.BRAVE_API_KEY.trim(), fetchImpl });
        }
        providerUsed = provider;
        if (rawHits.length > 0) return classifyRawHits(rawHits);
      } catch (err) {
        warnings.push(`Provider "${provider}" failed: ${err?.message || "Unknown error"}`);
      }
    }
    return null;
  })();

  const [directResults, searchClassified] = await Promise.all([Promise.all(directTasks), searchTask]);

  for (const item of directResults) {
    if (!item?.res?.shops?.length) continue;
    sourcesUsed.push(item.kind);
    if (!providerUsed) providerUsed = `dianping_${item.kind}`;
    if (item.kind === "must_eat") {
      listsAndGuides.push({
        title: `${cityInfo.en} (${cityZh}) Official Dianping Must-Eat List (${item.res.totalMustEatCount} total venues)`,
        url: `https://m.dianping.com/an/ranklist/musteat2023/page/index?notitlebar=1&ranktype=3&cityid=${cityInfo.id}`,
        snippet: `Official Dianping 必吃榜 ranking for ${cityZh}.`,
        kind: "must_eat_list",
      });
    } else if (item.kind === "dish_ranking" && item.res.dishName) {
      listsAndGuides.push({
        title: `${cityInfo.en} (${cityZh}) Top ${item.res.dishName} Popularity Ranking`,
        url: item.res.shops[0]?.sourceListUrl || `https://m.dianping.com/dishes/list/c${cityInfo.id}`,
        snippet: `Top ${item.res.shops.length} official Dianping popularity-ranked venues for ${item.res.dishName}.`,
        kind: "popular_dish_ranking",
      });
    }
    for (const shop of item.res.shops) {
      const prev = featuredById.get(shop.shopId);
      featuredById.set(shop.shopId, mergeShopRecord(prev, shop));
    }
  }

  if (searchClassified) {
    sourcesUsed.push(providerUsed || "search");
    for (const guide of searchClassified.guides || []) {
      if (!listsAndGuides.some((g) => g.url === guide.url)) {
        listsAndGuides.push(guide);
      }
    }
    // Expand any relevant dish list discovered via search
    if (searchClassified.dishLists?.length) {
      const seenSkus = new Set(matchedSkus.map((m) => m.skuId));
      const extraList = searchClassified.dishLists.find(
        (dl) => !seenSkus.has(dl.skuId) && isRelevantDishListTitle(dl.title, topicZh, topic)
      );
      if (extraList) {
        const res = await fetchDishRankingList(cityInfo.id || extraList.cityId, extraList.skuId, { fetchImpl }).catch(
          () => null
        );
        if (res?.shops?.length) {
          for (const shop of res.shops) {
            const prev = featuredById.get(shop.shopId);
            featuredById.set(shop.shopId, mergeShopRecord(prev, shop));
          }
        }
      }
    }

    // Also include verified search-discovered shops when official lists did not fill the requested limit
    // (especially helpful for overseas cities and non-food / custom editorial list topics).
    if (featuredById.size < safeLimit && searchClassified.shops?.length) {
      const extraIds = [];
      for (const hit of searchClassified.shops) {
        if (hit.explicitCityZh && cityInfo.zh && hit.explicitCityZh !== cityInfo.zh) continue;
        if (hit.isClosed) continue;
        if (featuredById.has(hit.shopId)) continue;
        featuredById.set(hit.shopId, {
          shopId: hit.shopId,
          numericId: /^\d+$/.test(hit.shopId) ? hit.shopId : null,
          name: hit.name,
          baseName: hit.name,
          hasGarbageTitle: hit.hasGarbageTitle,
          branchName: null,
          category: null,
          neighborhood: hit.neighborhood,
          cityId: null,
          cityName: null,
          rating: hit.rating,
          subScores: null,
          avgPriceCny: hit.avgPriceCny,
          priceBandCny: null,
          priceText: hit.priceText,
          status: hit.status,
          statusZh: null,
          isClosed: hit.isClosed,
          openingHours: null,
          address: null,
          addressMasked: false,
          rankBadge: hit.rankBadge,
          mustEat: Boolean(hit.rankBadge && hit.rankBadge.includes("必吃榜")),
          blackPearl: Boolean(hit.rankBadge && hit.rankBadge.includes("黑珍珠")),
          photoCount: hit.photoCount,
          photoCountNum: hit.photoCountNum,
          coverImage: null,
          topDishes: [],
          highlights: hit.searchSnippet && !hit.searchSnippet.startsWith("为您提供[") ? [hit.searchSnippet] : [],
          coordinates: null,
          links: buildPlaceLinks(hit.shopId, hit.name),
          searchRank: hit.searchRank,
          searchTitle: hit.searchTitle,
          searchSnippet: hit.searchSnippet,
          dataSource: "dianping_search_snippet",
        });
        extraIds.push(hit.shopId);
      }

      if (extraIds.length > 0 && !isShopEnrichmentCoolingDown()) {
        const liveBatch = await fetchDianpingShopsBatch(extraIds.slice(0, 3), {
          concurrency: 2,
          staggerMs: 150,
          fetchImpl,
          respectCooldown: true,
        });
        for (const live of liveBatch) {
          if (!live || live.error) continue;
          if (cityInfo.id && live.cityId && live.cityId !== cityInfo.id) {
            featuredById.delete(live.shopId);
            continue;
          }
          if (live.isClosed) {
            featuredById.delete(live.shopId);
            continue;
          }
          const prev = featuredById.get(live.shopId);
          featuredById.set(live.shopId, mergeShopRecord(prev, live));
        }
      }
    }
  }

  const featuredShops = sortPlaces(
    [...featuredById.values()].filter((p) => !p.isClosed && (!cityInfo.id || !p.cityId || p.cityId === cityInfo.id)),
    "relevance",
    terms.neighborhoodZh
  ).slice(0, safeLimit);

  return {
    configured: true,
    city: cityInfo,
    topic,
    translatedTopic: `${cityZh} ${topicZh}`,
    providerUsed,
    sourcesUsed: [...new Set(sourcesUsed)],
    warnings,
    listsAndGuides: listsAndGuides.slice(0, safeLimit),
    featuredShops,
  };
}
