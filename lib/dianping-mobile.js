import { buildPlaceLinks, extractCoordsFromDianpingUrl, gcj02ToWgs84, isValidCoordinatePair } from "./geo.js";
import { resolveCityById, translateStatus, translateSubScores } from "./cities.js";
import { parseCountToNumber } from "./dianping-lists.js";

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const RESERVED_TOKENS = new Set([
  "photos",
  "officialphotos",
  "review",
  "reviews",
  "review_all",
  "search",
  "shoplist",
  "dishes",
  "mylist",
  "citylist",
  "rankinglist",
  "discovery",
  "login",
  "pclogin",
  "smslogin",
  "edit",
  "index",
  "shop",
]);

const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const VERIFICATION_COOLDOWN_MS = 5 * 60 * 1000;

/** @type {Map<string, { expiresAt: number, value: any }>} */
const shopCache = new Map();
let verificationBlockedUntil = 0;

export function isShopEnrichmentCoolingDown() {
  return Date.now() < verificationBlockedUntil;
}

/**
 * Strictly allow only Dianping/Meituan hostnames to prevent SSRF when resolving short links.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
export function isAllowedDianpingHost(hostname) {
  if (!hostname || typeof hostname !== "string") return false;
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  return (
    host === "dianping.com" ||
    host.endsWith(".dianping.com") ||
    host === "dpurl.cn" ||
    host === "meituan.com" ||
    host.endsWith(".meituan.com")
  );
}

/**
 * Extract a Dianping shop ID (`1445650343` or `H2xSDIflTFu0QhLh`) from an ID,
 * full URL (`/shop/...`), subpage URL (`/shop/.../photos`), or share text.
 *
 * @param {string | number | null | undefined} input
 * @returns {string | null}
 */
export function extractShopId(input) {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  // Try matching `/shop/<id>` in raw text or decoded URL components.
  const candidates = [raw];
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded !== raw) candidates.push(decoded);
  } catch {
    // Ignore malformed percent encodings.
  }

  for (const text of candidates) {
    const pathMatch = text.match(/\/shop\/([A-Za-z0-9_-]{5,})(?:[/?#&]|$)/i);
    if (pathMatch) {
      const candidate = pathMatch[1];
      if (!RESERVED_TOKENS.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
    const queryMatch = text.match(/[?&#](?:shopUuid|shopuuid|shopId)=([A-Za-z0-9_-]{5,})(?:[&#]|$)/i);
    if (queryMatch) {
      const candidate = queryMatch[1];
      if (!RESERVED_TOKENS.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
  }

  // Bare ID input: either numeric >= 5 digits, or alphanumeric containing digits (or >= 12 chars).
  if (/^\d{5,}$/.test(raw)) {
    return raw;
  }
  if (/^[A-Za-z0-9_-]{6,32}$/.test(raw) && !RESERVED_TOKENS.has(raw.toLowerCase())) {
    const hasLetter = /[A-Za-z]/.test(raw);
    const hasDigit = /\d/.test(raw);
    if ((hasLetter && hasDigit) || raw.length >= 12) {
      return raw;
    }
  }

  return null;
}

/**
 * Resolve a shop ID directly or by following up to 3 redirects on allowlisted
 * Dianping short links (e.g. `https://dpurl.cn/...`).
 *
 * @param {string} input
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<string | null>}
 */
export async function resolveShopId(input, fetchImpl = fetch) {
  const direct = extractShopId(input);
  if (direct) return direct;

  const urlMatch = String(input || "").match(/https?:\/\/[^\s"'<>]+/i);
  if (!urlMatch) return null;

  let currentUrl = urlMatch[0];
  for (let hop = 0; hop < 3; hop++) {
    let parsed;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return null;
    }
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !isAllowedDianpingHost(parsed.hostname)) {
      throw new Error(`Disallowed host for Dianping link resolution: ${parsed.hostname}`);
    }

    const res = await fetchImpl(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": MOBILE_UA,
        "Accept-Language": "zh-CN,zh;q=0.9",
      },
      signal: AbortSignal.timeout(6000),
    });

    const location = res.headers?.get?.("location");
    if (!location) {
      return extractShopId(res.url || currentUrl);
    }

    const nextUrl = new URL(location, currentUrl).toString();
    const resolvedFromLocation = extractShopId(nextUrl);
    if (resolvedFromLocation) {
      return resolvedFromLocation;
    }

    const nextParsed = new URL(nextUrl);
    if (!isAllowedDianpingHost(nextParsed.hostname)) {
      return null;
    }
    currentUrl = nextUrl;
  }

  return null;
}

/**
 * Extract `window.__xhrCache__` JSON object using a balanced-brace scanner
 * that safely respects JSON string literals and escape sequences.
 *
 * @param {string} html
 * @returns {Record<string, any> | null}
 */
export function extractXhrCache(html) {
  if (!html || typeof html !== "string") return null;

  const markerMatch = html.match(/window\.__xhrCache__\s*=\s*\{/);
  if (!markerMatch || markerMatch.index === undefined) {
    return null;
  }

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
        const jsonSlice = html.slice(startIdx, i + 1);
        try {
          const parsed = JSON.parse(jsonSlice);
          return parsed && typeof parsed === "object" ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function findCacheEntry(cache, substr) {
  if (!cache) return null;
  for (const [key, value] of Object.entries(cache)) {
    if (key.includes(substr)) {
      return value?.data ?? value ?? null;
    }
  }
  return null;
}

function cleanText(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitleAndMeta(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleRaw = cleanText(titleMatch?.[1] || "");
  const bracketMatch = titleRaw.match(/【([^】]+)】/);
  const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  return {
    titleRaw,
    titleShopName: bracketMatch?.[1]?.trim() || "",
    metaDescription: cleanText(descMatch?.[1] || ""),
  };
}

function isBlockedPage(html) {
  const lower = html.toLowerCase();
  if (
    lower.includes("verify.meituan.com") ||
    lower.includes("spiderindefence") ||
    lower.includes("account.dianping.com/pclogin") ||
    lower.includes("mlogin.dianping.com")
  ) {
    return true;
  }
  return false;
}

/**
 * Parse SSR mobile Dianping shop HTML into a normalized English-friendly object.
 *
 * @param {string} html
 * @param {string} shopId
 */
export function parseMobileShopHtml(html, shopId) {
  if (!html || typeof html !== "string") {
    throw new Error("Empty response from Dianping mobile page");
  }
  if (isBlockedPage(html)) {
    const err = new Error("Dianping returned a login or verification challenge for this shop page");
    err.code = "verification_required";
    throw err;
  }

  const cache = extractXhrCache(html);
  const { titleRaw, titleShopName } = extractTitleAndMeta(html);

  if (!cache && !titleShopName) {
    const err = new Error("Could not find Dianping shop data in page response");
    err.code = "parse_failed";
    throw err;
  }

  const sb = findCacheEntry(cache, "unify/shop.bin") || {};
  const shopInfoWrap = findCacheEntry(cache, "wxmapi/shop/shopinfo") || {};
  const si = shopInfoWrap.shopInfo || shopInfoWrap || {};
  const rankWrap = findCacheEntry(cache, "wxmapi/shop/rankinfo") || {};
  const rankInfo = rankWrap.rankInfo || {};
  const serviceWrap = findCacheEntry(cache, "wxmapi/shop/shopservice") || {};
  const menuWrap = findCacheEntry(cache, "wxmapi/shop/shopmenu") || {};
  const dealsWrap = findCacheEntry(cache, "dealshelf/dealfilterlist") || {};
  const otherWrap = findCacheEntry(cache, "wxmapi/shop/shopother") || {};

  const baseName = cleanText(sb.name || "");
  const branchName = cleanText(sb.branchName || "");
  const fullName =
    cleanText(si.shopName || "") ||
    (baseName && branchName && !baseName.includes(branchName) ? `${baseName}(${branchName})` : baseName) ||
    titleShopName ||
    `Shop ${shopId}`;

  if (!sb.name && !si.shopName && !titleShopName) {
    const err = new Error(`Dianping shop ${shopId} returned no recognizable shop metadata`);
    err.code = "not_found";
    throw err;
  }

  // Rating: prefer explicit `shopPowerRate` ("4.7"), else `shopPower / 10` only when > 0.
  let rating = null;
  if (sb.shopPowerRate !== null && sb.shopPowerRate !== undefined && String(sb.shopPowerRate).trim() !== "") {
    const parsedRate = Number(sb.shopPowerRate);
    if (Number.isFinite(parsedRate) && parsedRate > 0) {
      rating = parsedRate;
    }
  } else if (typeof sb.shopPower === "number" && sb.shopPower > 0) {
    rating = Number((sb.shopPower / 10).toFixed(1));
  }

  // Average price per person in RMB.
  let avgPrice = null;
  if (typeof sb.avgPrice === "number" && sb.avgPrice > 0) {
    avgPrice = sb.avgPrice;
  } else if (typeof sb.priceText === "string") {
    const pm = sb.priceText.match(/(\d+)/);
    if (pm) avgPrice = Number(pm[1]);
  }
  const priceText = cleanText(sb.priceText || "") || (avgPrice ? `¥${avgPrice}/人` : "");

  // Business status & opening hours.
  const statusZh = cleanText(sb.bizStatusTime?.bizStatus || "");
  const statusEnglish = translateStatus(statusZh);
  const isClosed = statusZh === "已关门" || statusZh === "暂停营业";

  let openingHours = "";
  let extraAlias = "";
  const extraInfos = sb.shopExtraInfo?.shopExtraInfos;
  if (Array.isArray(extraInfos)) {
    const hoursEntry = extraInfos.find((e) => e?.name === "营业时间" || String(e?.name || "").includes("营业"));
    if (hoursEntry?.value) {
      openingHours = String(hoursEntry.value).replace(/\s*\n+\s*/g, " ").trim();
    }
    const aliasEntry = extraInfos.find((e) => e?.name === "商户别名");
    if (aliasEntry?.value) {
      extraAlias = cleanText(aliasEntry.value);
    }
  }

  // Ranking badge.
  const rankBadge = cleanText(sb.rank?.title || rankInfo.rankName || "") || null;
  const mustEat = Boolean(sb.rank?.mustEatIcon || (rankBadge && rankBadge.includes("必吃榜")));
  const blackPearl = Boolean(rankBadge && rankBadge.includes("黑珍珠"));

  // Recommended dishes.
  const rawDishes = si.dishTags?.dishTags;
  const topDishes = Array.isArray(rawDishes)
    ? rawDishes
        .filter((d) => d?.dishName)
        .slice(0, 15)
        .map((d) => ({
          name: cleanText(d.dishName),
          recommendCount: typeof d.recommendCount === "number" ? d.recommendCount : null,
          imageUrl: d.picUrl || null,
        }))
    : [];

  // Menu photos.
  const menuImages = Array.isArray(menuWrap.data?.menuList) ? menuWrap.data.menuList.slice(0, 5) : [];

  // Coordinates (GCJ-02 -> WGS-84).
  let gcj02 = null;
  if (isValidCoordinatePair(sb.lat, sb.lng)) {
    gcj02 = { lat: sb.lat, lng: sb.lng };
  } else if (isValidCoordinatePair(sb.geoPoint?.lat, sb.geoPoint?.lng)) {
    gcj02 = { lat: sb.geoPoint.lat, lng: sb.geoPoint.lng };
  } else {
    gcj02 =
      extractCoordsFromDianpingUrl(sb.taxi?.url) ||
      extractCoordsFromDianpingUrl(otherWrap.otherShopInfo?.daCheData?.skipUrl) ||
      null;
  }
  const wgs84 = gcj02 ? gcj02ToWgs84(gcj02.lat, gcj02.lng) : null;

  const address = cleanText(sb.address || "");
  const dealsCount =
    typeof dealsWrap.msg?.totalCount === "number"
      ? dealsWrap.msg.totalCount
      : typeof dealsWrap.totalCount === "number"
        ? dealsWrap.totalCount
        : null;

  const cityId = typeof sb.cityId === "number" ? sb.cityId : typeof si.cityId === "number" ? si.cityId : null;
  const resolvedCity = resolveCityById(cityId);
  const cityName = resolvedCity ? `${resolvedCity.en} (${resolvedCity.zh})` : null;
  const photoCount = cleanText(sb.picCountStr || "") || null;
  const photoCountNum = typeof sb.picCount === "number" && sb.picCount > 0 ? sb.picCount : parseCountToNumber(photoCount);
  const statusNote =
    statusZh === "休息中" || statusZh === "尚未营业"
      ? "Live status reflects current China Standard Time (UTC+8); venue operates during listed hours."
      : null;

  return {
    shopId: String(shopId),
    numericId: sb.id ? String(sb.id) : null,
    name: fullName,
    baseName: baseName || fullName,
    branchName: branchName || null,
    altName: cleanText(sb.altName || extraAlias || "") || null,
    branchCounts: typeof sb.branchCounts === "number" && sb.branchCounts > 0 ? sb.branchCounts : null,
    branchInfo: cleanText(sb.branchInfo || "") || null,
    category: cleanText(sb.categoryName || "") || null,
    neighborhood: cleanText(sb.regionName || "") || null,
    cityId,
    cityName,
    rating,
    subScores: translateSubScores(sb.scoreTextList),
    avgPriceCny: avgPrice,
    priceBandCny: null,
    priceText: priceText || null,
    status: statusEnglish,
    statusZh: statusZh || null,
    statusNote,
    isClosed,
    openingHours: openingHours || null,
    address: address || null,
    addressMasked: Boolean(address && address.includes("*")),
    rankBadge,
    mustEat,
    blackPearl,
    photoCount,
    photoCountNum,
    coverImage: sb.defaultPic ? String(sb.defaultPic).replace(/^http:\/\//, "https://") : null,
    topDishes,
    highlights: [],
    menuImages,
    services: {
      hasDeals: Boolean(sb.hasDeals || (dealsCount && dealsCount > 0)),
      dealsCount,
      hasQueue: Boolean(serviceWrap.hasQueue),
      hasReserve: Boolean(serviceWrap.hasReserve || sb.bookable),
      hasTakeaway: Boolean(serviceWrap.hasWaiMai || sb.hasTakeaway),
    },
    coordinates: gcj02 ? { gcj02, wgs84 } : null,
    links: buildPlaceLinks(String(shopId), fullName, gcj02),
    titleRaw: titleRaw || null,
    dataSource: "dianping_live",
    fetchedAt: new Date().toISOString(),
  };
}

function getCachedShop(shopId) {
  const entry = shopCache.get(shopId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    shopCache.delete(shopId);
    return null;
  }
  return entry.value;
}

function setCachedShop(shopId, value) {
  if (shopCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = shopCache.keys().next().value;
    if (oldestKey !== undefined) shopCache.delete(oldestKey);
  }
  shopCache.set(shopId, {
    expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS,
    value,
  });
}

function isRetryableNetworkError(err) {
  const msg = `${err?.message || ""} ${err?.cause?.code || ""} ${err?.code || ""}`.toLowerCase();
  return (
    msg.includes("econnreset") ||
    msg.includes("und_err_socket") ||
    msg.includes("premature") ||
    msg.includes("terminated") ||
    msg.includes("fetch failed")
  );
}

/**
 * Fetch and parse live shop details from `https://m.dianping.com/shop/<id>`.
 * Uses in-memory 30-minute TTL cache and retries once on transient socket resets.
 *
 * @param {string} shopIdOrUrl
 * @param {{ fetchImpl?: typeof fetch, skipCache?: boolean, respectCooldown?: boolean }} [options]
 */
export async function fetchDianpingShop(
  shopIdOrUrl,
  { fetchImpl = fetch, skipCache = false, respectCooldown = false } = {}
) {
  const shopId = await resolveShopId(shopIdOrUrl, fetchImpl);
  if (!shopId) {
    throw new Error(`Could not extract a valid Dianping shop ID from "${shopIdOrUrl}"`);
  }

  if (!skipCache) {
    const cached = getCachedShop(shopId);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  if (respectCooldown && isShopEnrichmentCoolingDown()) {
    const err = new Error("Dianping mobile shop endpoint is in temporary cooldown after rate limiting");
    err.code = "rate_limit_cooldown";
    throw err;
  }

  const targetUrl = `https://m.dianping.com/shop/${encodeURIComponent(shopId)}`;
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchImpl(targetUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": MOBILE_UA,
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(8000),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.("location") || "";
        if (
          location.includes("verify.meituan.com") ||
          location.includes("pclogin") ||
          location.includes("mlogin")
        ) {
          verificationBlockedUntil = Date.now() + VERIFICATION_COOLDOWN_MS;
          const err = new Error("Dianping redirected this shop request to login/verification");
          err.code = "verification_required";
          throw err;
        }
        const err = new Error(`Unexpected redirect (${res.status}) fetching shop ${shopId}`);
        err.code = "http_redirect";
        throw err;
      }

      if (!res.ok) {
        const err = new Error(`Dianping mobile page returned HTTP ${res.status} for shop ${shopId}`);
        err.code = `http_${res.status}`;
        throw err;
      }

      const html = await res.text();
      const parsed = parseMobileShopHtml(html, shopId);
      // Successful live fetch proves IP is not rate-limited; clear any lingering cooldown.
      verificationBlockedUntil = 0;
      setCachedShop(shopId, parsed);
      return { ...parsed, cached: false };
    } catch (err) {
      if (err?.code === "verification_required") {
        verificationBlockedUntil = Date.now() + VERIFICATION_COOLDOWN_MS;
      }
      lastError = err;
      if (attempt === 0 && isRetryableNetworkError(err)) {
        continue;
      }
      break;
    }
  }

  throw lastError;
}

/**
 * Enrich a small list of shop IDs gently with bounded concurrency, pacing, and a
 * verification circuit-breaker so we avoid triggering Dianping's per-IP rate limiter.
 *
 * @param {string[]} shopIds
 * @param {{ concurrency?: number, staggerMs?: number, fetchImpl?: typeof fetch, skipCache?: boolean, respectCooldown?: boolean }} [options]
 */
export async function fetchDianpingShopsBatch(
  shopIds,
  { concurrency = 2, staggerMs = 150, fetchImpl = fetch, skipCache = false, respectCooldown = true } = {}
) {
  const uniqueIds = [...new Set(shopIds.filter(Boolean).map(String))];
  const results = new Array(uniqueIds.length);
  let cursor = 0;
  let abortedForRateLimit = respectCooldown && isShopEnrichmentCoolingDown();

  const workerCount = Math.max(1, Math.min(concurrency, uniqueIds.length));
  const workers = Array.from({ length: workerCount }, async (_, workerIdx) => {
    if (staggerMs > 0 && workerIdx > 0 && !abortedForRateLimit) {
      await new Promise((r) => setTimeout(r, workerIdx * staggerMs));
    }
    while (cursor < uniqueIds.length) {
      const idx = cursor++;
      const id = uniqueIds[idx];

      if (!skipCache) {
        const cached = getCachedShop(id);
        if (cached) {
          results[idx] = { ...cached, cached: true };
          continue;
        }
      }

      if (abortedForRateLimit) {
        results[idx] = {
          shopId: id,
          error: "rate_limit_cooldown",
          message: "Skipped live shop fetch while Dianping rate-limit cooldown is active",
          links: buildPlaceLinks(id, `Shop ${id}`),
        };
        continue;
      }

      try {
        results[idx] = await fetchDianpingShop(id, { fetchImpl, skipCache, respectCooldown });
      } catch (err) {
        const code = err?.code || "fetch_failed";
        if (code === "verification_required" || code === "rate_limit_cooldown") {
          abortedForRateLimit = true;
        }
        results[idx] = {
          shopId: id,
          error: code,
          message: err?.message || "Failed to fetch shop details",
          links: buildPlaceLinks(id, `Shop ${id}`),
        };
      }

      if (staggerMs > 0 && cursor < uniqueIds.length && !abortedForRateLimit) {
        await new Promise((r) => setTimeout(r, staggerMs));
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export function clearShopCache() {
  shopCache.clear();
  verificationBlockedUntil = 0;
}
