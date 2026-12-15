import { buildChineseSearchTerms, resolveCity } from "./cities.js";
import { extractShopId, fetchDianpingShopsBatch } from "./dianping-mobile.js";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SETUP_INSTRUCTIONS = [
  "Configure at least one free Search API key in your environment (or Vercel Project Settings -> Environment Variables):",
  "- SERPER_API_KEY (recommended: 2,500 free Google queries at https://serper.dev)",
  "- TAVILY_API_KEY (1,000 free queries/month at https://tavily.com)",
  "- BRAVE_API_KEY (free tier at https://brave.com/search/api/)",
  "- Optional: DIANPING_COOKIE (your Dianping Cookie header, though cloud IPs may trigger verification)",
  "Note: get_dianping_shop and compare_dianping_shops work immediately with ZERO API keys when given a Dianping shop ID or share link.",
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

function classifyRawHits(rawHits) {
  const shopsById = new Map();
  const guidesByUrl = new Map();
  let rank = 1;

  for (const hit of rawHits) {
    const url = String(hit?.url || "").trim();
    const title = String(hit?.title || "").replace(/\s+/g, " ").trim();
    const snippet = String(hit?.snippet || "").replace(/\s+/g, " ").trim();
    if (!url || !/dianping\.com/i.test(url)) continue;

    const shopId = extractShopId(url);
    if (shopId) {
      if (!shopsById.has(shopId)) {
        shopsById.set(shopId, {
          shopId,
          searchRank: rank++,
          searchTitle: title,
          searchSnippet: snippet,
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
  };
}

function classifyGuideUrl(url) {
  if (/ranklist|rankinglist|musteat/i.test(url)) return "ranking_list";
  if (/dishes\/list/i.test(url)) return "popular_dish_ranking";
  if (/discovery/i.test(url)) return "guide_post";
  if (/mylist/i.test(url)) return "curated_list";
  return "dianping_page";
}

async function runSerperQuery(queryStr, { apiKey, fetchImpl }) {
  const res = await fetchImpl("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ q: queryStr, num: 20, hl: "zh-cn" }),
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

async function searchViaSerper({ primaryQuery, secondaryQuery }, { apiKey, fetchImpl }) {
  const firstHits = await runSerperQuery(primaryQuery, { apiKey, fetchImpl });
  const firstClassified = classifyRawHits(firstHits);
  if (firstClassified.shops.length >= 4 || !secondaryQuery) {
    return firstHits;
  }

  const secondHits = await runSerperQuery(secondaryQuery, { apiKey, fetchImpl });
  return [...firstHits, ...secondHits];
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
  if (firstClassified.shops.length >= 3 || !secondaryQuery) {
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

function sortPlaces(places, sortBy) {
  const copy = [...places];
  copy.sort((a, b) => {
    if (sortBy === "rating") {
      const ra = typeof a.rating === "number" ? a.rating : -1;
      const rb = typeof b.rating === "number" ? b.rating : -1;
      if (rb !== ra) return rb - ra;
      return (a.searchRank ?? 999) - (b.searchRank ?? 999);
    }

    if (sortBy === "price_asc") {
      const pa = typeof a.avgPriceCny === "number" && a.avgPriceCny > 0 ? a.avgPriceCny : Number.POSITIVE_INFINITY;
      const pb = typeof b.avgPriceCny === "number" && b.avgPriceCny > 0 ? b.avgPriceCny : Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return (b.rating ?? -1) - (a.rating ?? -1);
    }

    if (sortBy === "price_desc") {
      const pa = typeof a.avgPriceCny === "number" && a.avgPriceCny > 0 ? a.avgPriceCny : -1;
      const pb = typeof b.avgPriceCny === "number" && b.avgPriceCny > 0 ? b.avgPriceCny : -1;
      if (pb !== pa) return pb - pa;
      return (b.rating ?? -1) - (a.rating ?? -1);
    }

    // Default: relevance — prefer live-enriched shops over failed enrichments, then search rank.
    const ea = a.enrichmentError ? 1 : 0;
    const eb = b.enrichmentError ? 1 : 0;
    if (ea !== eb) return ea - eb;
    return (a.searchRank ?? 999) - (b.searchRank ?? 999);
  });
  return copy;
}

/**
 * Search Dianping places using configured providers and live-enrich each shop
 * from `m.dianping.com/shop/<id>`.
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
  limit = 6,
  sortBy = "relevance",
  includeClosed = false,
  env = process.env,
  fetchImpl = fetch,
}) {
  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 6));
  const cityInfo = resolveCity(city);
  const terms = buildChineseSearchTerms({ query, category, neighborhood });
  const searchLocationTerms = [cityInfo.zh || cityInfo.en, terms.neighborhoodZh, terms.termsZh]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const serperPrimaryQuery = `大众点评 ${searchLocationTerms} 营业时间`;
  const serperSecondaryQuery = `大众点评 ${searchLocationTerms} 商户`;
  const primaryQuery = `site:dianping.com/shop ${searchLocationTerms}`;
  const secondaryQuery = `site:dianping.com ${searchLocationTerms}`;
  const tavilyQuery = `${searchLocationTerms} 大众点评`;
  const cookieKeyword = [terms.neighborhoodZh, terms.termsZh].filter(Boolean).join(" ").trim() || terms.originalQuery;

  const { providers } = getConfiguredProviders(env);
  if (providers.length === 0) {
    return {
      configured: false,
      query,
      translatedQuery: searchLocationTerms,
      city: cityInfo,
      providerUsed: null,
      warnings: [],
      count: 0,
      filteredClosedCount: 0,
      places: [],
      relatedGuides: [],
      error: "No search provider is configured yet.",
      setupInstructions: SETUP_INSTRUCTIONS,
    };
  }

  const warnings = [];
  let providerUsed = null;
  let classified = null;
  let lastError = null;

  for (const provider of providers) {
    try {
      let rawHits = [];
      if (provider === "serper") {
        rawHits = await searchViaSerper(
          { primaryQuery: serperPrimaryQuery, secondaryQuery: serperSecondaryQuery },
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
      classified = candidate;
      if (candidate.shops.length > 0 || candidate.guides.length > 0) {
        break;
      }
      // If one provider returned 0 hits and there is another configured provider, try the next one.
      warnings.push(`Provider "${provider}" returned 0 Dianping results; trying next provider if available.`);
    } catch (err) {
      lastError = err;
      warnings.push(`Provider "${provider}" failed: ${err?.message || "Unknown error"}`);
    }
  }

  if (!classified) {
    return {
      configured: true,
      query,
      translatedQuery: searchLocationTerms,
      city: cityInfo,
      providerUsed: null,
      warnings,
      count: 0,
      filteredClosedCount: 0,
      places: [],
      relatedGuides: [],
      error: lastError?.message || "All configured search providers failed.",
    };
  }

  // Enrich slightly more shops than `safeLimit` so filtering closed shops still meets `safeLimit`.
  const enrichTargetCount = Math.min(Math.max(safeLimit + 3, 6), 12);
  const shopsToEnrich = classified.shops.slice(0, enrichTargetCount);
  const enrichedList = await fetchDianpingShopsBatch(
    shopsToEnrich.map((s) => s.shopId),
    { concurrency: 4, fetchImpl }
  );

  const enrichedById = new Map(enrichedList.map((item) => [item.shopId, item]));
  const merged = shopsToEnrich.map((hit) => {
    const live = enrichedById.get(hit.shopId);
    if (!live || live.error) {
      return {
        shopId: hit.shopId,
        name: hit.searchTitle || `Shop ${hit.shopId}`,
        searchTitle: hit.searchTitle,
        searchSnippet: hit.searchSnippet,
        searchRank: hit.searchRank,
        enrichmentError: live?.message || live?.error || "Live enrichment unavailable",
        links: live?.links || {
          dianpingWeb: `https://m.dianping.com/shop/${hit.shopId}`,
          dianpingDesktop: `https://www.dianping.com/shop/${hit.shopId}`,
          dianpingApp: `dianping://shopinfo?id=${hit.shopId}`,
        },
      };
    }

    return {
      ...live,
      searchTitle: hit.searchTitle,
      searchSnippet: hit.searchSnippet,
      searchRank: hit.searchRank,
    };
  });

  let filteredClosedCount = 0;
  const visible = includeClosed
    ? merged
    : merged.filter((place) => {
        if (place.isClosed) {
          filteredClosedCount++;
          return false;
        }
        return true;
      });

  const sorted = sortPlaces(visible, sortBy).slice(0, safeLimit);

  return {
    configured: true,
    query,
    translatedQuery: searchLocationTerms,
    city: cityInfo,
    providerUsed,
    warnings,
    count: sorted.length,
    totalDiscovered: classified.shops.length,
    filteredClosedCount,
    places: sorted,
    relatedGuides: classified.guides,
  };
}

/**
 * Search Dianping Must-Eat lists (必吃榜), Black Pearl (黑珍珠), and city rankings/guides.
 *
 * @param {{
 *   city?: string,
 *   topic?: string,
 *   limit?: number,
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch
 * }} options
 */
export async function searchDianpingLists({
  city = "Shanghai",
  topic = "必吃榜",
  limit = 6,
  env = process.env,
  fetchImpl = fetch,
}) {
  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 6));
  const cityInfo = resolveCity(city);
  const terms = buildChineseSearchTerms({ query: topic });
  const topicZh = terms.termsZh || "必吃榜";
  const cityZh = cityInfo.zh || cityInfo.en;

  const { providers } = getConfiguredProviders(env);
  const apiProviders = providers.filter((p) => p !== "dianping_cookie");
  if (apiProviders.length === 0) {
    return {
      configured: providers.length > 0,
      city: cityInfo,
      topic,
      translatedTopic: `${cityZh} ${topicZh}`,
      providerUsed: null,
      listsAndGuides: [],
      featuredShops: [],
      error:
        "Searching Dianping Must-Eat lists and editorial guides requires a Search API key (SERPER_API_KEY, TAVILY_API_KEY, or BRAVE_API_KEY).",
      setupInstructions: SETUP_INSTRUCTIONS,
    };
  }

  const serperListQuery = `大众点评 ${cityZh} ${topicZh} 必吃榜 排行榜`;
  const listQuery = `site:dianping.com ${cityZh} ${topicZh} (必吃榜 OR 黑珍珠 OR 排行榜 OR 榜单 OR 攻略)`;
  const tavilyQuery = `${cityZh} ${topicZh} 大众点评 必吃榜 黑珍珠 排行榜`;

  const warnings = [];
  let rawHits = [];
  let providerUsed = null;
  let lastError = null;

  for (const provider of apiProviders) {
    try {
      if (provider === "serper") {
        rawHits = await runSerperQuery(serperListQuery, { apiKey: env.SERPER_API_KEY.trim(), fetchImpl });
      } else if (provider === "tavily") {
        rawHits = await searchViaTavily({ queryStr: tavilyQuery }, { apiKey: env.TAVILY_API_KEY.trim(), fetchImpl });
      } else if (provider === "brave") {
        rawHits = await runBraveQuery(listQuery, { apiKey: env.BRAVE_API_KEY.trim(), fetchImpl });
      }
      providerUsed = provider;
      if (rawHits.length > 0) break;
    } catch (err) {
      lastError = err;
      warnings.push(`Provider "${provider}" failed: ${err?.message || "Unknown error"}`);
    }
  }

  if (!providerUsed) {
    return {
      configured: true,
      city: cityInfo,
      topic,
      translatedTopic: `${cityZh} ${topicZh}`,
      providerUsed: null,
      warnings,
      listsAndGuides: [],
      featuredShops: [],
      error: lastError?.message || "Failed to search Dianping lists.",
    };
  }

  const classified = classifyRawHits(rawHits);
  const shopIdsToEnrich = classified.shops.slice(0, Math.min(safeLimit, 6)).map((s) => s.shopId);
  const enrichedShops =
    shopIdsToEnrich.length > 0
      ? (await fetchDianpingShopsBatch(shopIdsToEnrich, { concurrency: 4, fetchImpl })).filter((s) => !s.error && !s.isClosed)
      : [];

  return {
    configured: true,
    city: cityInfo,
    topic,
    translatedTopic: `${cityZh} ${topicZh}`,
    providerUsed,
    warnings,
    listsAndGuides: classified.guides.slice(0, safeLimit),
    featuredShops: enrichedShops,
  };
}
