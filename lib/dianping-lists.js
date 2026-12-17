import { resolveCityById } from "./cities.js";
import { buildPlaceLinks } from "./geo.js";

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const LIST_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_LIST_CACHE_ENTRIES = 150;

/** @type {Map<string, { expiresAt: number, value: any }>} */
const listCache = new Map();

function getCached(key) {
  const entry = listCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    listCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (listCache.size >= MAX_LIST_CACHE_ENTRIES) {
    const oldest = listCache.keys().next().value;
    if (oldest !== undefined) listCache.delete(oldest);
  }
  listCache.set(key, { expiresAt: Date.now() + LIST_CACHE_TTL_MS, value });
}

export function clearListCache() {
  listCache.clear();
}

/**
 * Balanced-brace JSON extractor for inline assignments like
 * `window.PAGE_INITIAL_STATE = {...}` or `window.__INITIAL_STATE__ = {...}`.
 *
 * @param {string} html
 * @param {RegExp} markerRegex
 * @returns {Record<string, any> | null}
 */
export function extractAssignedJson(html, markerRegex) {
  if (!html || typeof html !== "string") return null;
  const markerMatch = html.match(markerRegex);
  if (!markerMatch || markerMatch.index === undefined) return null;

  const startIdx = html.indexOf("{", markerMatch.index);
  if (startIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(startIdx, i + 1));
          return parsed && typeof parsed === "object" ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Convert Dianping masked or numeric average price values into accurate price info.
 * For example `"1??"` becomes `~¥100–199/人` instead of falsely parsing `1`.
 *
 * @param {string | number | null | undefined} rawPrice
 */
export function parseDianpingPrice(rawPrice) {
  if (rawPrice === null || rawPrice === undefined) {
    return { avgPriceCny: null, priceBandCny: null, priceText: null };
  }
  if (typeof rawPrice === "number") {
    if (Number.isFinite(rawPrice) && rawPrice > 0) {
      return { avgPriceCny: Math.round(rawPrice), priceBandCny: null, priceText: `¥${Math.round(rawPrice)}/人` };
    }
    return { avgPriceCny: null, priceBandCny: null, priceText: null };
  }

  const trimmed = String(rawPrice).trim().replace(/^¥/, "").replace(/\/人$/, "").trim();
  if (!trimmed || /^\?+$/.test(trimmed)) {
    return { avgPriceCny: null, priceBandCny: null, priceText: null };
  }

  // Exact integer price
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return num > 0
      ? { avgPriceCny: num, priceBandCny: null, priceText: `¥${num}/人` }
      : { avgPriceCny: null, priceBandCny: null, priceText: null };
  }

  // Masked band like "1??" -> [100, 199], "8?" -> [80, 89], "2???" -> [2000, 2999]
  const maskedMatch = trimmed.match(/^([1-9]\d*)(\?+)$/);
  if (maskedMatch) {
    const prefix = Number(maskedMatch[1]);
    const qCount = maskedMatch[2].length;
    const factor = 10 ** qCount;
    const low = prefix * factor;
    const high = low + factor - 1;
    return {
      avgPriceCny: null,
      priceBandCny: [low, high],
      priceText: `~¥${low}–${high}/人`,
    };
  }

  return { avgPriceCny: null, priceBandCny: null, priceText: null };
}

/**
 * Parse Dianping count strings like `"57.4万"`, `"10万+"`, `"7079"` into numeric counts.
 *
 * @param {string | number | null | undefined} raw
 * @returns {number}
 */
export function parseCountToNumber(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const s = String(raw || "").replace(/[,+\s]/g, "").trim();
  if (!s) return 0;
  const wanMatch = s.match(/^(\d+(?:\.\d+)?)万/);
  if (wanMatch) return Math.round(Number(wanMatch[1]) * 10000);
  const numMatch = s.match(/^(\d+(?:\.\d+)?)/);
  return numMatch ? Math.round(Number(numMatch[1])) : 0;
}

function cleanStr(v) {
  if (v === null || v === undefined) return "";
  return String(v).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function toHttps(url) {
  if (!url || typeof url !== "string") return null;
  return url.replace(/^http:\/\//i, "https://");
}

/**
 * Parse SSR HTML of `https://m.dianping.com/dishes/list/c<cityId>d<skuId>?notitlebar=1`.
 * Returns up to 20 official Dianping popularity-ranked shops in one request without rate limiting.
 *
 * @param {string} html
 * @param {{ expectedCityId?: number | null, sourceUrl?: string }} [options]
 */
export function parseDishRankingHtml(html, { expectedCityId = null, sourceUrl = "" } = {}) {
  const state = extractAssignedJson(html, /window\.PAGE_INITIAL_STATE\s*=\s*\{/);
  const init = state?._context?.pageInitData;
  if (!init || !init.shopData || !Array.isArray(init.shopData.shoplist)) {
    return { cityId: null, cityName: "", dishName: "", totalShopCount: 0, shops: [] };
  }

  const pageCityId = Number(init.cityInfo?.cityId ?? init.cityid) || null;
  const pageCityName = cleanStr(init.cityInfo?.cityName || "");
  const dishTitle = cleanStr(init.spuInfo?.name || "");

  if (expectedCityId && pageCityId && pageCityId !== expectedCityId) {
    return { cityId: pageCityId, cityName: pageCityName, dishName: dishTitle, totalShopCount: 0, shops: [] };
  }

  const resolvedCity = resolveCityById(pageCityId);
  const cityLabel = resolvedCity ? `${resolvedCity.en} (${resolvedCity.zh})` : pageCityName || null;

  const shops = [];
  for (const item of init.shopData.shoplist) {
    const si = item?.shopinfo || {};
    const shopId = String(item?.shopId || si.shopId || "").trim();
    if (!shopId) continue;

    const itemCityId = Number(si.cityId || pageCityId) || null;
    if (expectedCityId && itemCityId && itemCityId !== expectedCityId) continue;

    const baseName = cleanStr(si.shopName || "");
    const branchName = cleanStr(si.branchName || "");
    const fullName = baseName && branchName && !baseName.includes(branchName) ? `${baseName}(${branchName})` : baseName || `Shop ${shopId}`;

    const ratingNum = Number(si.fiveScore);
    const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum : null;
    const priceInfo = parseDianpingPrice(si.avgPrice ?? item.price);
    const category = cleanStr(si.shopBackCategoryList?.[0]?.categoryName || si.mainCategoryName || "") || null;
    const neighborhood = cleanStr(si.mainRegionName || "") || null;
    const favorCount = cleanStr(si.favorCount || "") || null;
    const rankNum = Number(item.rank) || null;
    const mustEat = Boolean(item.unmissableShop);
    const blackPearl = Boolean(item.blackPearlShop);

    const badgeParts = [];
    if (dishTitle && rankNum) {
      badgeParts.push(`${pageCityName}${dishTitle}人气商户榜 · 第${rankNum}名`);
    }
    if (mustEat) badgeParts.push("大众点评必吃榜");
    if (blackPearl) badgeParts.push("黑珍珠餐厅");

    const highlights = [];
    const shopDesc = cleanStr(item.shopDesc || "");
    const dishDesc = cleanStr(item.dishDesc || "");
    if (shopDesc) highlights.push(shopDesc);
    if (dishDesc && dishDesc !== shopDesc) highlights.push(dishDesc);

    const dishName = cleanStr(item.dishName || dishTitle);
    const recCount = typeof item.recommendCount === "number" && item.recommendCount > 0 ? item.recommendCount : null;
    const topDishes = dishName
      ? [{ name: dishName, recommendCount: recCount, imageUrl: toHttps(item.picUrl) }]
      : [];

    shops.push({
      shopId,
      numericId: /^\d+$/.test(shopId) ? shopId : null,
      shopUuid: cleanStr(si.shopUuid || si.uuid || item.shopUuid || "") || null,
      name: fullName,
      baseName: baseName || fullName,
      branchName: branchName || null,
      altName: cleanStr(si.altName || "") || null,
      category,
      neighborhood,
      cityId: itemCityId,
      cityName: cityLabel,
      rating,
      subScores: null,
      avgPriceCny: priceInfo.avgPriceCny,
      priceBandCny: priceInfo.priceBandCny,
      priceText: priceInfo.priceText,
      status: "Active (Dianping Ranked)",
      statusZh: null,
      isClosed: false,
      openingHours: null,
      address: null,
      addressMasked: false,
      rankBadge: badgeParts.join(" | ") || null,
      dishRank: rankNum,
      mustEat,
      blackPearl,
      favorCount,
      favorCountNum: parseCountToNumber(favorCount),
      photoCount: null,
      photoCountNum: 0,
      coverImage: toHttps(item.picUrl),
      topDishes,
      highlights,
      menuImages: [],
      services: null,
      coordinates: null,
      links: buildPlaceLinks(shopId, fullName),
      dataSource: "dianping_dish_ranking",
      sourceListUrl: sourceUrl || null,
      fetchedAt: new Date().toISOString(),
    });
  }

  return {
    cityId: pageCityId,
    cityName: pageCityName,
    dishName: dishTitle,
    totalShopCount: Number(init.shopData.shopCount) || shops.length,
    shops,
  };
}

/**
 * Fetch and parse an official Dianping dish popularity ranking page.
 *
 * @param {number} cityId
 * @param {string | number} skuId
 * @param {{ fetchImpl?: typeof fetch, skipCache?: boolean }} [options]
 */
export async function fetchDishRankingList(cityId, skuId, { fetchImpl = fetch, skipCache = false } = {}) {
  const safeCityId = Number(cityId);
  const safeSkuId = String(skuId || "").replace(/\D/g, "");
  if (!safeCityId || !safeSkuId) {
    return { cityId: null, cityName: "", dishName: "", totalShopCount: 0, shops: [] };
  }

  const cacheKey = `dish:${safeCityId}:${safeSkuId}`;
  if (!skipCache) {
    const hit = getCached(cacheKey);
    if (hit) return hit;
  }

  const url = `https://m.dianping.com/dishes/list/c${safeCityId}d${safeSkuId}?notitlebar=1`;
  const res = await fetchImpl(url, {
    method: "GET",
    redirect: "manual",
    headers: {
      "User-Agent": MOBILE_UA,
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    return { cityId: safeCityId, cityName: "", dishName: "", totalShopCount: 0, shops: [] };
  }

  const html = await res.text();
  const parsed = parseDishRankingHtml(html, { expectedCityId: safeCityId, sourceUrl: url });
  if (parsed.shops.length > 0) {
    setCached(cacheKey, parsed);
  }
  return parsed;
}

/**
 * Parse SSR HTML of Dianping's official Must-Eat List (`必吃榜`) page.
 *
 * @param {string} html
 * @param {{ expectedCityId?: number | null, sourceUrl?: string }} [options]
 */
export function parseMustEatHtml(html, { expectedCityId = null, sourceUrl = "" } = {}) {
  const state = extractAssignedJson(html, /window\.__INITIAL_STATE__\s*=\s*\{/);
  if (!state?.shopInfo || !Array.isArray(state.shopInfo.shopList)) {
    return { cityId: null, cityName: "", totalMustEatCount: 0, regions: [], shops: [] };
  }

  const pageCityId = Number(state.baseInfo?.cityId) || null;
  const pageCityName = cleanStr(state.baseInfo?.cityName || "");
  if (expectedCityId && pageCityId && pageCityId !== expectedCityId) {
    return { cityId: pageCityId, cityName: pageCityName, totalMustEatCount: 0, regions: [], shops: [] };
  }

  const resolvedCity = resolveCityById(pageCityId);
  const cityLabel = resolvedCity ? `${resolvedCity.en} (${resolvedCity.zh})` : pageCityName || null;

  // Flatten available neighborhood regions for regionid filtering.
  const regions = [];
  for (const group of state.filter?.regionList || []) {
    for (const block of group?.list || []) {
      for (const sub of block?.subRegions || []) {
        if (sub?.regionId && sub?.regionName) {
          regions.push({ regionId: Number(sub.regionId), regionName: cleanStr(sub.regionName) });
        }
      }
    }
  }

  const shops = [];
  for (const item of state.shopInfo.shopList) {
    const shopId = String(item?.shopId || "").trim();
    if (!shopId) continue;

    const fullName = cleanStr(item.shopName || "") || `Shop ${shopId}`;
    const ratingNum = Number(item.fiveScore);
    const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum : null;
    const priceInfo = parseDianpingPrice(item.price);
    const inRankYearText = cleanStr(item.inRankYearText || "");
    const rankBadge = inRankYearText ? `大众点评必吃榜 · ${inRankYearText}` : "大众点评必吃榜";

    const highlights = [];
    for (const r of item.recommendReasonList || []) {
      const text = cleanStr(r);
      if (text) highlights.push(text);
    }
    const topDishes = [];
    for (const tag of item.shopTags || []) {
      const text = cleanStr(tag);
      if (!text) continue;
      highlights.push(text);
      const dishMatch = text.match(/(\d+)人推荐[""「]([^""」]+)[""」]/);
      if (dishMatch) {
        topDishes.push({ name: dishMatch[2], recommendCount: Number(dishMatch[1]), imageUrl: null });
      }
    }

    const nearLandmarks = Array.isArray(item.nearLandmarkList)
      ? item.nearLandmarkList.map(cleanStr).filter(Boolean)
      : [];

    shops.push({
      shopId,
      numericId: /^\d+$/.test(shopId) ? shopId : null,
      shopUuid: cleanStr(item.shopUuid || item.uuid || "") || null,
      name: fullName,
      baseName: fullName,
      branchName: null,
      altName: null,
      category: cleanStr(item.mainCategoryName || "") || null,
      neighborhood: cleanStr(item.mainRegionName || "") || null,
      cityId: pageCityId,
      cityName: cityLabel,
      rating,
      subScores: null,
      avgPriceCny: priceInfo.avgPriceCny,
      priceBandCny: priceInfo.priceBandCny,
      priceText: priceInfo.priceText,
      status: "Active (Must-Eat List)",
      statusZh: null,
      isClosed: false,
      openingHours: null,
      address: null,
      addressMasked: false,
      rankBadge,
      mustEat: true,
      blackPearl: false,
      favorCount: null,
      favorCountNum: 0,
      photoCount: null,
      photoCountNum: 0,
      coverImage: toHttps(item.picUrlList?.[0]),
      topDishes,
      highlights,
      nearLandmarks,
      menuImages: [],
      services: {
        hasDeals: false,
        dealsCount: null,
        hasQueue: false,
        hasReserve: Array.isArray(item.shopIcons) && item.shopIcons.includes("booking"),
        hasTakeaway: false,
      },
      coordinates: null,
      links: buildPlaceLinks(shopId, fullName),
      dataSource: "dianping_must_eat",
      sourceListUrl: sourceUrl || null,
      fetchedAt: new Date().toISOString(),
    });
  }

  return {
    cityId: pageCityId,
    cityName: pageCityName,
    totalMustEatCount: Array.isArray(state.shopInfo.shopIds) ? state.shopInfo.shopIds.length : shops.length,
    regions,
    shops,
  };
}

/**
 * Fetch Dianping's official Must-Eat List (`必吃榜`) for a city, optionally filtered to a neighborhood.
 *
 * @param {number} cityId
 * @param {{ neighborhoodZh?: string, fetchImpl?: typeof fetch, skipCache?: boolean }} [options]
 */
export async function fetchMustEatList(cityId, { neighborhoodZh = "", fetchImpl = fetch, skipCache = false } = {}) {
  const safeCityId = Number(cityId);
  if (!safeCityId) {
    return { cityId: null, cityName: "", totalMustEatCount: 0, regions: [], shops: [] };
  }

  const baseKey = `musteat:${safeCityId}:0`;
  let baseData = !skipCache ? getCached(baseKey) : null;

  if (!baseData) {
    const baseUrl = `https://m.dianping.com/an/ranklist/musteat2023/page/index?notitlebar=1&ranktype=3&cityid=${safeCityId}`;
    const res = await fetchImpl(baseUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": MOBILE_UA,
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return { cityId: safeCityId, cityName: "", totalMustEatCount: 0, regions: [], shops: [] };
    }

    const html = await res.text();
    baseData = parseMustEatHtml(html, { expectedCityId: safeCityId, sourceUrl: baseUrl });
    if (baseData.shops.length > 0) {
      setCached(baseKey, baseData);
    }
  }

  // If a neighborhood was requested and matches a known Dianping regionId, fetch the region-filtered slice.
  const nb = cleanStr(neighborhoodZh);
  if (nb && baseData.regions?.length > 0) {
    const matchedRegion = baseData.regions.find(
      (r) => r.regionId > 0 && (r.regionName.includes(nb) || nb.includes(r.regionName.replace(/商圈$/, "")))
    );
    if (matchedRegion) {
      const regKey = `musteat:${safeCityId}:${matchedRegion.regionId}`;
      let regData = !skipCache ? getCached(regKey) : null;
      if (!regData) {
        const regUrl = `https://m.dianping.com/an/ranklist/musteat2023/page/index?notitlebar=1&ranktype=3&cityid=${safeCityId}&regionid=${matchedRegion.regionId}`;
        const regRes = await fetchImpl(regUrl, {
          method: "GET",
          redirect: "manual",
          headers: {
            "User-Agent": MOBILE_UA,
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            Accept: "text/html,application/xhtml+xml",
          },
          signal: AbortSignal.timeout(8000),
        });
        if (regRes.ok) {
          const regHtml = await regRes.text();
          regData = parseMustEatHtml(regHtml, { expectedCityId: safeCityId, sourceUrl: regUrl });
          if (regData.shops.length > 0) {
            setCached(regKey, regData);
          }
        }
      }
      if (regData?.shops?.length > 0) {
        return regData;
      }
    }
  }

  return baseData;
}
