import { buildChineseSearchTerms, resolveCity } from "./cities.js";
import { buildPlaceLinks } from "./geo.js";

const DEFAULT_PUBLIC_BASE_URL = "https://dianping-mcp.vercel.app";
const STOREFRONT_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_STOREFRONT_CACHE_ENTRIES = 200;

/** @type {Map<string, { expiresAt: number, value: any }>} */
const storefrontCache = new Map();

function getCached(key) {
  const entry = storefrontCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    storefrontCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (storefrontCache.size >= MAX_STOREFRONT_CACHE_ENTRIES) {
    const oldest = storefrontCache.keys().next().value;
    if (oldest !== undefined) storefrontCache.delete(oldest);
  }
  storefrontCache.set(key, { expiresAt: Date.now() + STOREFRONT_CACHE_TTL_MS, value });
}

export function clearStorefrontCache() {
  storefrontCache.clear();
}

export function getPublicBaseUrl(env = process.env) {
  const custom = env?.DIANPING_PUBLIC_URL?.trim();
  if (custom) return custom.replace(/\/+$/, "");
  return DEFAULT_PUBLIC_BASE_URL;
}

/**
 * Upgrade http -> https for known HTTPS image CDNs and validate URL syntax.
 */
export function normalizeImageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.protocol === "http:" && /(?:meituan\.net|dpfile\.com|gstatic\.com|googleusercontent\.com)$/i.test(u.hostname)) {
      u.protocol = "https:";
    }
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Check if an image URL lives on a host explicitly allowlisted in our MCP App CSP `resourceDomains`.
 */
export function isDirectCspSafeImageUrl(rawUrl) {
  const normalized = normalizeImageUrl(rawUrl);
  if (!normalized) return false;
  try {
    const u = new URL(normalized);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return (
      h === "dianping-mcp.vercel.app" ||
      h.endsWith(".meituan.net") ||
      h.endsWith(".dpfile.com") ||
      h.endsWith(".gstatic.com") ||
      h === "lh3.googleusercontent.com"
    );
  } catch {
    return false;
  }
}

/**
 * Build a same-origin Vercel edge-cached proxy URL for arbitrary storefront image hosts
 * (with optional Google thumbnail fallback) so images load cleanly inside strict CSP sandboxes.
 */
export function buildProxyImageUrl(rawUrl, { fallbackUrl = null, env = process.env } = {}) {
  const normalized = normalizeImageUrl(rawUrl);
  if (!normalized) return null;
  const baseUrl = getPublicBaseUrl(env);
  if (normalized.startsWith(`${baseUrl}/api/img`)) return normalized;

  const params = new URLSearchParams({ u: normalized });
  const fb = normalizeImageUrl(fallbackUrl);
  if (fb && fb !== normalized) {
    params.set("fb", fb);
  }
  return `${baseUrl}/api/img?${params.toString()}`;
}

/**
 * Return the best displayable image URL for strict CSP widgets (direct for allowlisted Dianping/Google CDNs,
 * proxied via `/api/img` for third-party hosts).
 */
export function toSafeWidgetImageUrl(rawUrl, { fallbackUrl = null, env = process.env } = {}) {
  const normalized = normalizeImageUrl(rawUrl);
  if (!normalized) return null;
  if (isDirectCspSafeImageUrl(normalized)) return normalized;
  return buildProxyImageUrl(normalized, { fallbackUrl, env });
}

const BLOCKED_IMAGE_DOMAINS = [
  "shutterstock.com",
  "istockphoto.com",
  "123rf.com",
  "depositphotos.com",
  "dreamstime.com",
  "veer.com",
  "nipic.com",
  "58pic.com",
  "ibaotu.com",
  "vcg.com",
];

const PREFERRED_PHOTO_DOMAINS = [
  "meituan.net",
  "dpfile.com",
  "dianping.com",
  "xhscdn.com",
  "xiaohongshu.com",
  "mafengwo.net",
  "trip.com",
  "ctrip.com",
  "shobserver.com",
  "sinaimg.cn",
  "qpic.cn",
  "googleusercontent.com",
];

function stripBranchSuffix(name) {
  return String(name || "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreStorefrontCandidate(item, { baseName, cityZh, neighborhoodZh }) {
  const imageUrl = normalizeImageUrl(item?.imageUrl);
  const thumbUrl = normalizeImageUrl(item?.thumbnailUrl);
  if (!imageUrl && !thumbUrl) return -999;

  const checkUrl = imageUrl || thumbUrl;
  let hostname = "";
  try {
    hostname = new URL(checkUrl).hostname.toLowerCase();
  } catch {
    return -999;
  }

  if (BLOCKED_IMAGE_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
    return -999;
  }
  if (/\.svg(?:\?|$)|\.gif(?:\?|$)/i.test(checkUrl)) {
    return -999;
  }

  const w = Number(item?.imageWidth) || 0;
  const h = Number(item?.imageHeight) || 0;
  if ((w > 0 && w < 180) || (h > 0 && h < 120)) {
    return -999;
  }

  const title = String(item?.title || "").trim();
  const source = String(item?.source || "").trim();
  const hay = `${title} ${source} ${item?.link || ""}`.toLowerCase();

  let score = 10;

  // Strong exterior / storefront keywords
  if (/(?:门头|店面|招牌|入口|外观|外景|门口|街景|storefront|exterior|entrance|facade|signage)/i.test(hay)) {
    score += 32;
  }
  // Shop name match
  const shortBase = baseName.replace(/[·•・\s]/g, "").slice(0, 6).toLowerCase();
  if (shortBase.length >= 2 && hay.replace(/[·•・\s]/g, "").includes(shortBase)) {
    score += 20;
  }
  // City / neighborhood match
  if (cityZh && hay.includes(cityZh.toLowerCase())) score += 8;
  if (neighborhoodZh && hay.includes(neighborhoodZh.replace(/商圈$/, "").toLowerCase())) score += 8;

  // Trusted dining / travel hosts
  if (PREFERRED_PHOTO_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
    score += 10;
  }

  // Landscape framing typical of storefront exteriors
  if (w >= 400 && h >= 220 && w >= h * 0.9) {
    score += 8;
  }

  // Penalize non-storefront clutter (recipes, QR codes, logos, maps)
  if (/(?:做法|食谱|教程|二维码|logo|图标|海报|广告|招商|加盟|菜单价目)/i.test(hay)) {
    score -= 22;
  }

  return score;
}

async function runSerperImageSearch(queryStr, { isChina = true, apiKey, fetchImpl }) {
  const payload = {
    q: queryStr,
    num: 10,
    ...(isChina ? { gl: "cn", hl: "zh-cn" } : { hl: "en" }),
  };

  const res = await fetchImpl("https://google.serper.dev/images", {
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
    throw new Error(`Serper Images API error (${res.status}): ${text.slice(0, 160)}`);
  }

  const data = await res.json();
  return Array.isArray(data?.images) ? data.images : [];
}

/**
 * Fetch real street-level storefront (`门头`) photos for a specific venue on demand.
 * Uses 1 Serper Images query (cached 60 minutes) and returns CSP-safe proxied URLs
 * plus Google thumbnail fallbacks so images always load reliably inside Claude, Gemini, and the Web UI.
 *
 * @param {{
 *   shopName: string,
 *   city?: string,
 *   neighborhood?: string,
 *   shopId?: string,
 *   limit?: number,
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export async function fetchShopStorefront({
  shopName,
  city = "Shanghai",
  neighborhood = "",
  shopId = "",
  limit = 4,
  env = process.env,
  fetchImpl = fetch,
}) {
  const cleanName = String(shopName || "").trim();
  if (!cleanName) {
    return {
      ok: false,
      error: "Missing required `shopName` parameter.",
      photos: [],
    };
  }

  const safeLimit = Math.max(1, Math.min(6, Number(limit) || 4));
  const cityInfo = resolveCity(city);
  const cityZh = cityInfo.zh || cityInfo.en;
  const isChina = cityInfo.country === "China" || cityInfo.country === "Hong Kong" || cityInfo.country === "Macau" || cityInfo.country === "Taiwan";
  const terms = buildChineseSearchTerms({ query: cleanName, neighborhood });
  const neighborhoodZh = terms.neighborhoodZh || "";
  const baseName = stripBranchSuffix(cleanName) || cleanName;

  const cacheKey = `sf:${cityZh}:${cleanName.toLowerCase()}:${neighborhoodZh.toLowerCase()}:${safeLimit}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const apiKey = env?.SERPER_API_KEY?.trim();
  const primaryQuery = isChina
    ? [cleanName, cityZh, neighborhoodZh, "门头"].filter(Boolean).join(" ")
    : [cleanName, cityInfo.en, neighborhood, "storefront exterior"].filter(Boolean).join(" ");

  const links = shopId
    ? buildPlaceLinks(shopId, cleanName)
    : {
        dianpingSearch: `https://www.dianping.com/search/keyword/${cityInfo.id || 1}/0_${encodeURIComponent(baseName)}`,
        googleImages: `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(primaryQuery)}`,
      };
  if (!links.googleImages) {
    links.googleImages = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(primaryQuery)}`;
  }

  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      shopName: cleanName,
      shopId: shopId || null,
      city: cityInfo,
      neighborhood: neighborhoodZh || neighborhood || null,
      queryUsed: primaryQuery,
      count: 0,
      photos: [],
      links,
      error: "SERPER_API_KEY is not configured; cannot fetch live storefront photos.",
    };
  }

  let rawImages = [];
  let queryUsed = primaryQuery;

  try {
    rawImages = await runSerperImageSearch(primaryQuery, { isChina, apiKey, fetchImpl });

    // If the full branch-qualified name was too narrow, retry once with the clean brand name.
    if (rawImages.length < 2 && baseName !== cleanName) {
      const fallbackQuery = isChina
        ? [baseName, cityZh, "门头 店面"].filter(Boolean).join(" ")
        : [baseName, cityInfo.en, "storefront"].filter(Boolean).join(" ");
      const extra = await runSerperImageSearch(fallbackQuery, { isChina, apiKey, fetchImpl }).catch(() => []);
      if (extra.length > 0) {
        rawImages = [...rawImages, ...extra];
        queryUsed = `${primaryQuery} + ${fallbackQuery}`;
      }
    }
  } catch (err) {
    return {
      ok: false,
      configured: true,
      shopName: cleanName,
      shopId: shopId || null,
      city: cityInfo,
      neighborhood: neighborhoodZh || neighborhood || null,
      queryUsed,
      count: 0,
      photos: [],
      links,
      error: err?.message || "Failed to fetch storefront photos",
    };
  }

  const seenUrls = new Set();
  const scored = [];

  for (const item of rawImages) {
    const score = scoreStorefrontCandidate(item, { baseName, cityZh, neighborhoodZh });
    if (score < 0) continue;

    const imageUrl = normalizeImageUrl(item?.imageUrl);
    const thumbnailUrl = normalizeImageUrl(item?.thumbnailUrl);
    const keyUrl = imageUrl || thumbnailUrl;
    if (!keyUrl || seenUrls.has(keyUrl)) continue;
    seenUrls.add(keyUrl);

    const proxyUrl = imageUrl
      ? buildProxyImageUrl(imageUrl, { fallbackUrl: thumbnailUrl, env })
      : thumbnailUrl;

    scored.push({
      score,
      photo: {
        title: String(item?.title || `${cleanName} storefront`).trim(),
        source: String(item?.source || "").trim() || null,
        sourcePageUrl: normalizeImageUrl(item?.link),
        imageUrl: imageUrl || thumbnailUrl,
        thumbnailUrl: thumbnailUrl || imageUrl,
        displayUrl: proxyUrl || thumbnailUrl || imageUrl,
        width: Number(item?.imageWidth) || null,
        height: Number(item?.imageHeight) || null,
        kind: "storefront",
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const photos = scored.slice(0, safeLimit).map((s) => s.photo);

  const result = {
    ok: true,
    configured: true,
    mode: "storefront",
    shopName: cleanName,
    baseName,
    shopId: shopId || null,
    city: cityInfo,
    neighborhood: neighborhoodZh || neighborhood || null,
    queryUsed,
    count: photos.length,
    photos,
    links,
    fetchedAt: new Date().toISOString(),
  };

  if (photos.length > 0) {
    setCached(cacheKey, result);
  }
  return { ...result, cached: false };
}
