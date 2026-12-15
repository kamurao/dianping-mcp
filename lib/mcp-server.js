import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { listCities, resolveCity } from "./cities.js";
import { fetchDianpingShop } from "./dianping-mobile.js";
import { getConfiguredProviders, searchDianpingLists, searchDianpingPlaces } from "./search-providers.js";

const SERVER_INSTRUCTIONS = [
  "You are connected to dianping-mcp, an English-friendly gateway to Dianping (大众点评).",
  "When presenting places to the user:",
  "1. Translate Chinese names, neighborhoods, categories, ranking badges, and recommended dishes into natural English while keeping the original Chinese in parentheses so the user can show taxi drivers, navigate in AMap/Apple Maps, or order at the table.",
  "2. Highlight key decision signals: overall rating (/5), sub-scores (Taste/Ambiance/Service), average spend (¥/person), open/closed status, opening hours, official Dianping ranking badges (e.g. Must-Eat List / area popularity rank), and top recommended dishes.",
  "3. Include clickable Dianping and Map links (Apple Maps / AMap / Google Maps).",
  "4. If addressMasked is true (ending in ******), note that Dianping masks exact street numbers on unauthenticated web views, and recommend tapping the map link or opening the Dianping link for exact GPS pin navigation.",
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
      `### ${prefix}${place.name} (ID: ${place.shopId})`,
      place.searchSnippet ? `- Summary: ${place.searchSnippet}` : null,
      `- Note: Live mobile enrichment failed (${place.enrichmentError})`,
      `- Dianping: ${place.links?.dianpingWeb || `https://m.dianping.com/shop/${place.shopId}`}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const lines = [`### ${prefix}${place.name}`];
  const metaBits = [];
  if (place.rating !== null && place.rating !== undefined) metaBits.push(`Rating: ${place.rating}/5`);
  if (place.priceText) metaBits.push(`Avg: ${place.priceText}`);
  if (place.category) metaBits.push(`Category: ${place.category}`);
  if (place.neighborhood) metaBits.push(`Area: ${place.neighborhood}`);
  if (place.status) metaBits.push(`Status: ${place.status}${place.statusZh ? ` (${place.statusZh})` : ""}`);
  if (metaBits.length > 0) lines.push(`- ${metaBits.join(" | ")}`);

  const subScoreStr = formatSubScores(place.subScores);
  if (subScoreStr) lines.push(`- Sub-scores: ${subScoreStr}`);
  if (place.rankBadge) lines.push(`- Dianping Rank: ${place.rankBadge}`);
  if (place.openingHours) lines.push(`- Hours: ${place.openingHours}`);
  if (place.address) {
    lines.push(
      `- Address: ${place.address}${place.addressMasked ? " (street tail masked by Dianping; use map link for exact GPS pin)" : ""}`
    );
  }
  if (Array.isArray(place.topDishes) && place.topDishes.length > 0) {
    const dishesStr = place.topDishes
      .slice(0, 6)
      .map((d) => (d.recommendCount ? `${d.name} (${d.recommendCount} votes)` : d.name))
      .join(", ");
    lines.push(`- Top Dishes: ${dishesStr}`);
  }
  const links = [];
  if (place.links?.dianpingWeb) links.push(`[Dianping](${place.links.dianpingWeb})`);
  if (place.links?.appleMaps) links.push(`[Apple Maps](${place.links.appleMaps})`);
  if (place.links?.amap) links.push(`[AMap](${place.links.amap})`);
  if (place.links?.googleMaps) links.push(`[Google Maps](${place.links.googleMaps})`);
  if (links.length > 0) lines.push(`- Links: ${links.join(" · ")}`);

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
      version: "1.0.0",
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
        "Search Dianping (大众点评) for restaurants, cafes, bars, shopping malls, boutiques, massage/spa, hotels, and local spots in China (or overseas cities). Accepts English or Chinese queries and live-enriches each place with rating, taste/ambiance/service sub-scores, ¥/person, open/closed status, hours, ranking badges, top recommended dishes, and map links.",
      inputSchema: {
        query: z.string().min(1).describe("What to search for in English or Chinese (e.g., 'hotpot', 'dim sum', 'specialty coffee', 'vintage shopping', 'foot massage')."),
        city: z
          .string()
          .optional()
          .default("Shanghai")
          .describe("City in English, pinyin, or Chinese (e.g., 'Shanghai', 'Beijing', 'Chengdu', 'Shenzhen', 'Tokyo', '上海'). Defaults to Shanghai."),
        neighborhood: z
          .string()
          .optional()
          .default("")
          .describe("Optional neighborhood or landmark (e.g., 'French Concession', 'Sanlitun', 'Taikoo Li', '静安寺')."),
        category: z
          .string()
          .optional()
          .default("")
          .describe("Optional broad category hint: food, coffee, bar, shopping, massage, beauty, hotel, attraction."),
        limit: z.number().int().min(1).max(10).optional().default(6).describe("Max places to return (1-10, default 6)."),
        sortBy: z
          .enum(["relevance", "rating", "price_asc", "price_desc"])
          .optional()
          .default("relevance")
          .describe("Sort order for enriched results."),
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

        const header = [
          `## Dianping Search: "${args.query}" in ${result.city.en}${result.city.zh ? ` (${result.city.zh})` : ""}`,
          `- Translated query: \`${result.translatedQuery}\` | Provider: \`${result.providerUsed || "none"}\` | Returned: ${result.count} place(s)${result.filteredClosedCount ? ` (filtered ${result.filteredClosedCount} closed)` : ""}`,
          result.warnings?.length ? `- Warnings: ${result.warnings.join(" ; ")}` : null,
          result.error ? `- Error: ${result.error}` : null,
        ]
          .filter(Boolean)
          .join("\n");

        const placesMd =
          result.places.length > 0
            ? result.places.map((p, i) => formatPlaceSummary(p, i)).join("\n\n")
            : "_No live shop results matched that query._";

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
        const place = await fetchDianpingShop(shop, { fetchImpl });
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
        const resolvedList = await Promise.all(
          shops.map(async (entry) => {
            try {
              return await fetchDianpingShop(entry, { fetchImpl });
            } catch (err) {
              return {
                shopId: entry,
                error: err?.code || "fetch_failed",
                message: err?.message || "Failed to fetch shop",
              };
            }
          })
        );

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
      title: "Search Dianping Must-Eat Lists & Guides",
      description:
        "Find official Dianping Must-Eat Lists (必吃榜), Black Pearl (黑珍珠), popularity rankings, and local dining/shopping guides for a city, plus live-enriched featured shops.",
      inputSchema: {
        city: z
          .string()
          .optional()
          .default("Shanghai")
          .describe("City in English or Chinese (e.g., 'Shanghai', 'Chengdu', 'Beijing')."),
        topic: z
          .string()
          .optional()
          .default("必吃榜")
          .describe("Topic or cuisine in English or Chinese (e.g., 'must eat', 'hotpot', 'coffee', 'shopping', '必吃榜')."),
        limit: z.number().int().min(1).max(10).optional().default(6).describe("Max results (1-10)."),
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

        const guideLines = result.listsAndGuides.length
          ? result.listsAndGuides
              .map((g, i) => `${i + 1}. **[${g.title}](${g.url})** (${g.kind})\n   ${g.snippet || ""}`)
              .join("\n")
          : "_No list pages returned._";

        const shopLines = result.featuredShops.length
          ? `\n\n### Featured Shops\n${result.featuredShops.map((s, i) => formatPlaceSummary(s, i)).join("\n\n")}`
          : "";

        const md = `## Dianping Lists & Rankings: ${result.city.en} (${result.city.zh || result.city.en}) — "${args.topic}"\n\n${guideLines}${shopLines}`;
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
        "Inspect which search providers are configured, check whether MCP authentication is enabled, and list built-in supported cities.",
      inputSchema: {
        cityQuery: z
          .string()
          .optional()
          .describe("Optional city name to test city resolution (e.g., 'Chengdu', 'Tokyo')."),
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

      const payload = {
        ok: true,
        server: "dianping-mcp",
        version: "1.0.0",
        configuredProviders: status.providers,
        searchReady: status.providers.length > 0,
        shopLinkLookupReady: true,
        authEnabled: Boolean(env.MCP_AUTH_TOKEN?.trim()),
        resolvedCity,
        builtInCityCount: cities.length,
        builtInCities: cities.map((c) => `${c.en} (${c.zh})`),
      };

      const md = [
        "## Dianping MCP Server Status",
        `- Search Providers Configured: ${status.providers.length > 0 ? status.providers.join(", ") : "None (add SERPER_API_KEY, TAVILY_API_KEY, or BRAVE_API_KEY in Vercel)"}`,
        `- Direct Shop Link / ID Lookup (\`get_dianping_shop\`): Always Ready (no key required)`,
        `- Auth Protection (\`MCP_AUTH_TOKEN\`): ${payload.authEnabled ? "Enabled" : "Disabled"}`,
        resolvedCity ? `- Resolved "${cityQuery}": ${resolvedCity.en} (${resolvedCity.zh || "N/A"}, ID: ${resolvedCity.id ?? "Search API"})` : null,
        `- Built-in Cities (${cities.length}): ${cities.slice(0, 22).map((c) => `${c.en}/${c.zh}`).join(", ")} (+ ${cities.length - 22} more)`,
      ]
        .filter(Boolean)
        .join("\n");

      return buildTextResult(md, payload);
    }
  );

  return server;
}
