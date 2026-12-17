import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { listCities, resolveCity } from "./cities.js";
import { fetchDianpingShop, isShopEnrichmentCoolingDown } from "./dianping-mobile.js";
import { getConfiguredProviders, searchDianpingLists, searchDianpingPlaces } from "./search-providers.js";

const SERVER_INSTRUCTIONS = [
  "You are connected to dianping-mcp v2, an English-friendly gateway to Dianping (大众点评).",
  "When presenting places to the user:",
  "1. Translate Chinese names, neighborhoods, categories, ranking badges, taste highlights, and recommended dishes into natural English while keeping the original Chinese in parentheses so the user can show taxi drivers, navigate in AMap/Apple Maps, or order at the table.",
  "2. Highlight key decision signals: Dianping rating (/5), sub-scores (Taste/Ambiance/Service), average spend (¥/person or ~¥ band), Must-Eat (必吃榜) / Black Pearl (黑珍珠) honors, popularity (saves/photos), community taste highlights, opening hours, and top recommended dishes.",
  "3. Status note: 'Closed (Outside Hours)' (休息中) reflects live China Standard Time (UTC+8) right now — it does NOT mean the restaurant is permanently closed. Do not warn travelers planning ahead that an outside-hours spot is shut down.",
  "4. Include clickable Dianping and Map links (Apple Maps / AMap / Google Maps). Prefer `unmaskedAddress` when present; if only a masked Dianping address (`******`) is present, recommend using the map or Dianping link for exact GPS pin navigation.",
  "5. Be transparent about sources: entries with `dataSource: google_places` are supplemental Google Places matches (their rating is a Google rating, not a Dianping score).",
].join("\n");

function formatSubScores(subScores) {
  if (!subScores) return null;
  const parts = [];
  if (typeof subScores.taste === "number") parts.push(`Taste ${subScores.taste}`);
  if (typeof subScores.selection === "number") parts.push(`Selection ${subScores.selection}`);
  if (typeof subScores.effectiveness === "number") parts.push(`Effectiveness ${subScores.effectiveness}`);
  if (typeof subScores.ambiance === "number") parts.push(`Ambiance ${subScores.ambiance}`);
  if (typeof subScores.service === "number") parts.push(`Service ${subScores.service}`);
  if (typeof subScores.staff === "number") parts.push(`Staff ${subScores.staff}`);
  if (typeof subScores.value === "number") parts.push(`Value ${subScores.value}`);
  if (typeof subScores.facilities === "number") parts.push(`Facilities ${subScores.facilities}`);
  if (typeof subScores.cleanliness === "number") parts.push(`Cleanliness ${subScores.cleanliness}`);
  if (parts.length > 0) return parts.join(" · ");
  return Array.isArray(subScores.raw) ? subScores.raw.join(" · ") : null;
}

function formatPlaceSummary(place, index = null) {
  const prefix = index !== null ? `${index + 1}. ` : "";
  if (place.enrichmentError) {
    return [
      `### ${prefix}${place.name}${place.shopId ? ` (ID: ${place.shopId})` : ""}`,
      place.searchSnippet ? `- Summary: ${place.searchSnippet}` : null,
      `- Note: Live mobile enrichment skipped (${place.enrichmentError})`,
      `- Dianping: ${place.links?.dianpingWeb || `https://m.dianping.com/shop/${place.shopId}`}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const honors = [];
  if (place.mustEat) honors.push("Must-Eat 必吃榜");
  if (place.blackPearl) honors.push("Black Pearl 黑珍珠");
  const honorSuffix = honors.length > 0 ? ` [${honors.join(" · ")}]` : "";
  const aliasSuffix = place.altName && !place.name.includes(place.altName) ? ` (${place.altName})` : "";

  const lines = [`### ${prefix}${place.name}${aliasSuffix}${honorSuffix}`];
  const metaBits = [];
  if (place.rating !== null && place.rating !== undefined) {
    metaBits.push(`Dianping: ${place.rating}/5`);
  } else if (typeof place.googleRating === "number") {
    metaBits.push(
      `Google: ${place.googleRating}/5${place.googleReviewCount ? ` (${place.googleReviewCount} reviews)` : ""}`
    );
  }
  if (place.priceText) metaBits.push(`Avg: ${place.priceText}`);
  if (place.category) metaBits.push(`Category: ${place.category}`);
  if (place.neighborhood) metaBits.push(`Area: ${place.neighborhood}`);
  if (place.cityName) metaBits.push(`City: ${place.cityName}`);
  if (place.favorCount) metaBits.push(`Saves: ${place.favorCount}`);
  else if (place.photoCount) metaBits.push(`Photos: ${place.photoCount}`);
  if (place.status && place.status !== "Unknown") {
    metaBits.push(`Status: ${place.status}${place.statusZh ? ` (${place.statusZh})` : ""}`);
  }
  if (metaBits.length > 0) lines.push(`- ${metaBits.join(" | ")}`);

  const subScoreStr = formatSubScores(place.subScores);
  if (subScoreStr) lines.push(`- Sub-scores: ${subScoreStr}`);
  if (place.rankBadge) lines.push(`- Dianping Rank: ${place.rankBadge}`);
  if (place.openingHours) lines.push(`- Hours: ${place.openingHours}`);
  if (place.statusNote) lines.push(`- Timing Note: ${place.statusNote}`);
  if (place.unmaskedAddress) {
    lines.push(`- Address: ${place.unmaskedAddress}`);
  } else if (place.address) {
    lines.push(
      `- Address: ${place.address}${place.addressMasked ? " (street tail masked by Dianping; use map link for exact GPS pin)" : ""}`
    );
  }
  if (Array.isArray(place.nearLandmarks) && place.nearLandmarks.length > 0) {
    lines.push(`- Near: ${place.nearLandmarks.join(", ")}`);
  }
  if (place.branchInfo) {
    lines.push(`- Branches: ${place.branchInfo}`);
  }
  if (Array.isArray(place.topDishes) && place.topDishes.length > 0) {
    const dishesStr = place.topDishes
      .slice(0, 6)
      .map((d) => (d.recommendCount ? `${d.name} (${d.recommendCount} votes)` : d.name))
      .join(", ");
    lines.push(`- Top Dishes: ${dishesStr}`);
  }
  if (Array.isArray(place.highlights) && place.highlights.length > 0) {
    lines.push(`- Highlights: ${place.highlights.slice(0, 2).join(" / ")}`);
  }

  const links = [];
  if (place.links?.dianpingWeb) links.push(`[Dianping](${place.links.dianpingWeb})`);
  if (place.links?.dianpingSearch) links.push(`[Search Dianping](${place.links.dianpingSearch})`);
  if (place.links?.appleMaps) links.push(`[Apple Maps](${place.links.appleMaps})`);
  if (place.links?.amap) links.push(`[AMap](${place.links.amap})`);
  if (place.links?.googleMaps) links.push(`[Google Maps](${place.links.googleMaps})`);
  if (links.length > 0) lines.push(`- Links: ${links.join(" · ")}`);

  if (place.dataSource) {
    lines.push(`- Source: \`${place.dataSource}\``);
  }

  return lines.join("\n");
}

function buildTextResult(markdown, payload) {
  return {
    content: [
      {
        type: "text",
        text: `${markdown}\n\n<json>\n${JSON.stringify(payload, null, 2)}\n</json>`,
      },
    ],
  };
}

/**
 * Create a configured Dianping MCP Server instance with all 5 read-only tools.
 *
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options]
 */
export function createDianpingMcpServer({ env = process.env, fetchImpl = fetch } = {}) {
  const server = new McpServer(
    {
      name: "dianping-mcp",
      version: "2.0.0",
    },
    {
      instructions: SERVER_INSTRUCTIONS,
      capabilities: {
        tools: {},
      },
    }
  );

  // 1. search_dianping
  server.registerTool(
    "search_dianping",
    {
      title: "Search Dianping Places",
      description:
        "Search Dianping (大众点评) for restaurants, cafes, bars, shopping malls, boutiques, vintage stores, massage/spa, hotels, and local spots in China (or overseas cities). Combines official Dianping dish popularity rankings, Must-Eat lists, search discovery, strict city verification, live shop enrichment, and address unmasking. Accepts English or Chinese queries.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe(
            "What to search for in English or Chinese (e.g., 'hotpot', 'peking duck', 'xiaolongbao', 'dim sum', 'specialty coffee', 'vintage clothing', 'shopping mall', 'foot massage')."
          ),
        city: z
          .string()
          .optional()
          .default("Shanghai")
          .describe(
            "City in English, pinyin, or Chinese (e.g., 'Shanghai', 'Beijing', 'Chengdu', 'Shenzhen', 'Guangzhou', 'Hong Kong', 'Tokyo', '上海'). Defaults to Shanghai."
          ),
        neighborhood: z
          .string()
          .optional()
          .default("")
          .describe("Optional neighborhood or landmark (e.g., 'French Concession', 'Jing'an', 'Sanlitun', 'Taikoo Li', '静安寺')."),
        category: z
          .string()
          .optional()
          .default("")
          .describe("Optional broad category hint: food, coffee, bar, shopping, massage, beauty, hotel, attraction."),
        limit: z.number().int().min(1).max(20).optional().default(10).describe("Max places to return (1-20, default 10)."),
        sortBy: z
          .enum(["relevance", "rating", "price_asc", "price_desc"])
          .optional()
          .default("relevance")
          .describe("Sort order for results (default 'relevance' ranks by Dianping quality, honors, neighborhood match, and popularity)."),
        includeClosed: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include permanently/temporarily closed shops (default false)."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await searchDianpingPlaces({
          query: args.query,
          city: args.city,
          neighborhood: args.neighborhood,
          category: args.category,
          limit: args.limit,
          sortBy: args.sortBy,
          includeClosed: args.includeClosed,
          env,
          fetchImpl,
        });

        if (!result.configured) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `${result.error}\n\n${result.setupInstructions}\n\n<json>\n${JSON.stringify(result, null, 2)}\n</json>`,
              },
            ],
          };
        }

        const filterNotes = [];
        if (result.filteredClosedCount) filterNotes.push(`filtered ${result.filteredClosedCount} closed`);
        if (result.filteredWrongCityCount) filterNotes.push(`filtered ${result.filteredWrongCityCount} wrong-city`);

        const header = [
          `## Dianping Search: "${args.query}" in ${result.city.en}${result.city.zh ? ` (${result.city.zh})` : ""}`,
          `- Translated query: \`${result.translatedQuery}\` | Sources: \`${(result.sourcesUsed || []).join(", ") || result.providerUsed || "none"}\` | Returned: ${result.count} place(s)${filterNotes.length ? ` (${filterNotes.join(", ")})` : ""}`,
          result.warnings?.length ? `- Warnings: ${result.warnings.join(" ; ")}` : null,
          result.error ? `- Error: ${result.error}` : null,
        ]
          .filter(Boolean)
          .join("\n");

        const placesMd =
          result.places.length > 0
            ? result.places.map((p, i) => formatPlaceSummary(p, i)).join("\n\n")
            : "_No matching venues found for that query._";

        const guidesMd =
          result.relatedGuides?.length > 0
            ? `\n\n### Related Dianping Lists & Guides\n${result.relatedGuides
                .slice(0, 5)
                .map((g) => `- [${g.title}](${g.url})${g.snippet ? ` — ${g.snippet}` : ""}`)
                .join("\n")}`
            : "";

        return buildTextResult(`${header}\n\n${placesMd}${guidesMd}`, result);
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `search_dianping failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 2. get_dianping_shop
  server.registerTool(
    "get_dianping_shop",
    {
      title: "Get Dianping Shop Details",
      description:
        "Inspect any specific Dianping shop by shop ID, URL (dianping.com/shop/... or dpurl.cn short link), or pasted Dianping share text. Works with zero Search API keys and returns live rating, sub-scores, ¥/person, open status, opening hours, ranking badge, top recommended dishes, menu photo URLs, and GPS map links.",
      inputSchema: {
        shop: z
          .string()
          .min(1)
          .describe("Dianping shop ID (e.g., '1445650343' or 'H2xSDIflTFu0QhLh'), full URL, or pasted Dianping share text."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async ({ shop }) => {
      try {
        const place = await fetchDianpingShop(shop, { fetchImpl, respectCooldown: false });
        const md = formatPlaceSummary(place);
        return buildTextResult(md, place);
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `get_dianping_shop failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 3. compare_dianping_shops
  server.registerTool(
    "compare_dianping_shops",
    {
      title: "Compare Multiple Dianping Shops",
      description:
        "Fetch and compare up to 5 Dianping shops side-by-side by their shop IDs or URLs (ratings, sub-scores, ¥/person, status, ranking badges, and top dishes).",
      inputSchema: {
        shops: z
          .array(z.string().min(1))
          .min(2)
          .max(5)
          .describe("Array of 2 to 5 Dianping shop IDs, URLs, or share texts."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async ({ shops }) => {
      try {
        const resolvedList = [];
        for (const entry of shops) {
          try {
            resolvedList.push(await fetchDianpingShop(entry, { fetchImpl, respectCooldown: false }));
          } catch (err) {
            resolvedList.push({
              shopId: entry,
              error: err?.code || "fetch_failed",
              message: err?.message || "Failed to fetch shop",
            });
          }
        }

        const rows = resolvedList.map((p) => {
          if (p.error) {
            return `| ${p.shopId} | Error: ${p.message} | - | - | - | - |`;
          }
          const dishes = (p.topDishes || [])
            .slice(0, 3)
            .map((d) => d.name)
            .join(", ");
          return `| ${p.name} | ${p.rating ?? "-"} | ${p.priceText || "-"} | ${p.status} | ${p.neighborhood || "-"} | ${dishes || "-"} |`;
        });

        const table = [
          "## Dianping Shop Comparison",
          "| Place | Rating | Avg Price | Status | Area | Top Dishes |",
          "| --- | --- | --- | --- | --- | --- |",
          ...rows,
          "",
          ...resolvedList.map((p, i) => formatPlaceSummary(p, i)),
        ].join("\n");

        return buildTextResult(table, { count: resolvedList.length, shops: resolvedList });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `compare_dianping_shops failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 4. search_dianping_lists
  server.registerTool(
    "search_dianping_lists",
    {
      title: "Search Dianping Must-Eat Lists & Rankings",
      description:
        "Fetch official Dianping Must-Eat Lists (必吃榜), dish popularity rankings, Black Pearl (黑珍珠), and local guides for a city (and optional neighborhood), returning hydrated top-ranked restaurants with ratings, prices, landmarks, and taste highlights.",
      inputSchema: {
        city: z
          .string()
          .optional()
          .default("Shanghai")
          .describe("City in English or Chinese (e.g., 'Shanghai', 'Chengdu', 'Beijing', 'Guangzhou', 'Hong Kong')."),
        topic: z
          .string()
          .optional()
          .default("必吃榜")
          .describe("Topic or dish in English or Chinese (e.g., 'must eat', 'peking duck', 'xiaolongbao', 'coffee', '必吃榜')."),
        neighborhood: z
          .string()
          .optional()
          .default("")
          .describe("Optional neighborhood filter for official Must-Eat lists (e.g., 'Jing'an', 'Xintiandi', 'Lujiazui')."),
        limit: z.number().int().min(1).max(20).optional().default(10).describe("Max results (1-20, default 10)."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await searchDianpingLists({
          city: args.city,
          topic: args.topic,
          neighborhood: args.neighborhood,
          limit: args.limit,
          env,
          fetchImpl,
        });

        if (result.error && !result.listsAndGuides.length && !result.featuredShops.length) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `${result.error}\n\n${result.setupInstructions || ""}\n\n<json>\n${JSON.stringify(result, null, 2)}\n</json>`,
              },
            ],
          };
        }

        const shopLines = result.featuredShops.length
          ? `### Official Ranked Places (${result.featuredShops.length})\n\n${result.featuredShops
              .map((s, i) => formatPlaceSummary(s, i))
              .join("\n\n")}`
          : "_No hydrated list shops returned._";

        const guideLines = result.listsAndGuides.length
          ? `\n\n### Official Lists & Guides\n${result.listsAndGuides
              .map((g, i) => `${i + 1}. **[${g.title}](${g.url})** (${g.kind})${g.snippet ? ` — ${g.snippet}` : ""}`)
              .join("\n")}`
          : "";

        const md = `## Dianping Lists & Rankings: ${result.city.en} (${result.city.zh || result.city.en}) — "${args.topic}"\n\n${shopLines}${guideLines}`;
        return buildTextResult(md, result);
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `search_dianping_lists failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 5. check_dianping_status
  server.registerTool(
    "check_dianping_status",
    {
      title: "Check Dianping MCP Status & Supported Cities",
      description:
        "Inspect which search providers are configured, check rate-limit cooldown state and MCP auth status, and list built-in supported cities.",
      inputSchema: {
        cityQuery: z
          .string()
          .optional()
          .describe("Optional city name to test city resolution (e.g., 'Chengdu', 'Changsha', 'Hong Kong')."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ cityQuery } = {}) => {
      const status = getConfiguredProviders(env);
      const cities = listCities();
      const resolvedCity = cityQuery ? resolveCity(cityQuery) : null;
      const shopCooldown = isShopEnrichmentCoolingDown();

      const payload = {
        ok: true,
        server: "dianping-mcp",
        version: "2.0.0",
        configuredProviders: status.providers,
        searchReady: status.providers.length > 0,
        officialRankingsReady: true,
        shopLinkLookupReady: true,
        liveShopRateLimitCooldown: shopCooldown,
        authEnabled: Boolean(env.MCP_AUTH_TOKEN?.trim()),
        resolvedCity,
        builtInCityCount: cities.length,
        builtInCities: cities.map((c) => `${c.en} (${c.zh}${c.id ? `, id=${c.id}` : ""})`),
      };

      const md = [
        "## Dianping MCP Server Status (v2.0.0)",
        `- Search Providers Configured: ${status.providers.length > 0 ? status.providers.join(", ") : "None (add SERPER_API_KEY, TAVILY_API_KEY, or BRAVE_API_KEY in Vercel)"}`,
        `- Official Dianping Dish Rankings & Must-Eat Lists: Always Ready (no key required for built-in cities)`,
        `- Direct Shop Link / ID Lookup (\`get_dianping_shop\`): Always Ready${shopCooldown ? " (mobile `/shop` in temporary rate-limit cooldown)" : ""}`,
        `- Auth Protection (\`MCP_AUTH_TOKEN\`): ${payload.authEnabled ? "Enabled" : "Disabled"}`,
        resolvedCity
          ? `- Resolved "${cityQuery}": ${resolvedCity.en} (${resolvedCity.zh || "N/A"}, ID: ${resolvedCity.id ?? "Search API"})`
          : null,
        `- Built-in Cities (${cities.length}): ${cities.slice(0, 25).map((c) => `${c.en}/${c.zh}`).join(", ")} (+ ${cities.length - 25} more)`,
      ]
        .filter(Boolean)
        .join("\n");

      return buildTextResult(md, payload);
    }
  );

  return server;
}
