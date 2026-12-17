import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { listCities, resolveCity } from "./cities.js";
import { fetchDianpingShop, isShopEnrichmentCoolingDown } from "./dianping-mobile.js";
import { buildExplorerUiHtml, EXPLORER_UI_URI, getExplorerUiResourceMeta } from "./mcp-app-ui.js";
import { getConfiguredProviders, searchDianpingLists, searchDianpingPlaces } from "./search-providers.js";
import { fetchShopStorefront, toSafeWidgetImageUrl } from "./storefront.js";

const SERVER_VERSION = "2.1.0";

const SERVER_INSTRUCTIONS = [
  "You are connected to dianping-mcp v2.1, an English-friendly gateway to Dianping (大众点评) with inline visual cards and on-demand street-level storefront (门头) photos.",
  "When presenting places to the user:",
  "1. Translate Chinese names, neighborhoods, categories, ranking badges, taste highlights, and recommended dishes into natural English while keeping the original Chinese in parentheses so the user can show taxi drivers, navigate in AMap/Apple Maps, or order at the table.",
  "2. Highlight key decision signals: Dianping rating (/5), sub-scores (Taste/Ambiance/Service), average spend (¥/person or ~¥ band), Must-Eat (必吃榜) / Black Pearl (黑珍珠) honors, popularity (saves/photos), community taste highlights, opening hours, and top recommended dishes.",
  "3. Status note: 'Closed (Outside Hours)' (休息中) reflects live China Standard Time (UTC+8) right now — it does NOT mean the restaurant is permanently closed. Do not warn travelers planning ahead that an outside-hours spot is shut down.",
  "4. Include clickable Dianping and Map links (Apple Maps / AMap / Google Maps). Prefer `unmaskedAddress` when present; if only a masked Dianping address (`******`) is present, recommend using the map or Dianping link for exact GPS pin navigation.",
  "5. Be transparent about sources: entries with `dataSource: google_places` are supplemental Google Places matches (their rating is a Google rating, not a Dianping score).",
  "6. Storefront photo prompt (ALWAYS do this): After presenting numbered search results or Must-Eat list results, ALWAYS end with a brief, friendly question asking the user if they'd like to see the street-level storefront photo (`门头`) for any of the places (by number or name) so they can easily recognize the entrance from the street — and call `get_shop_storefront` whenever they pick one or more places.",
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

function enrichPlaceWidgetUrls(place, env) {
  if (!place || typeof place !== "object") return place;
  if (!place.coverImage) return place;
  return {
    ...place,
    coverImageWidgetUrl: toSafeWidgetImageUrl(place.coverImage, { env }),
  };
}

function attachWidgetUrls(payload, env) {
  if (!payload || typeof payload !== "object") return payload;
  const next = { ...payload };
  if (Array.isArray(next.places)) {
    next.places = next.places.map((p) => enrichPlaceWidgetUrls(p, env));
  }
  if (Array.isArray(next.featuredShops)) {
    next.featuredShops = next.featuredShops.map((p) => enrichPlaceWidgetUrls(p, env));
  }
  if (Array.isArray(next.shops)) {
    next.shops = next.shops.map((p) => enrichPlaceWidgetUrls(p, env));
  }
  if (next.coverImage) {
    next.coverImageWidgetUrl = toSafeWidgetImageUrl(next.coverImage, { env });
  }
  return next;
}

function formatPlaceSummary(place, index = null, env = process.env) {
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
  const imgUrl = place.coverImage ? toSafeWidgetImageUrl(place.coverImage, { env }) : null;
  if (imgUrl) {
    lines.push(`![${place.name}](${imgUrl})`);
  }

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

function buildTextResult(markdown, payload, { includeStructured = false } = {}) {
  const result = {
    content: [
      {
        type: "text",
        text: `${markdown}\n\n<json>\n${JSON.stringify(payload, null, 2)}\n</json>`,
      },
    ],
  };
  if (includeStructured && payload && typeof payload === "object") {
    result.structuredContent = payload;
  }
  return result;
}

const EXPLORER_UI_TOOL_META = {
  ui: {
    resourceUri: EXPLORER_UI_URI,
  },
};

/**
 * Create a configured Dianping MCP Server instance with all 6 read-only tools
 * and the inline MCP Apps visual card UI (`ui://dianping/explorer.html`).
 *
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options]
 */
export function createDianpingMcpServer({ env = process.env, fetchImpl = fetch } = {}) {
  const server = new McpServer(
    {
      name: "dianping-mcp",
      version: SERVER_VERSION,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  // Register unified MCP App inline UI resource (renders inline in Claude, ChatGPT, VS Code, Antigravity)
  registerAppResource(
    server,
    "Dianping Explorer Inline View",
    EXPLORER_UI_URI,
    {
      description:
        "Interactive Dianping place cards with cover photos, ratings, Must-Eat badges, tap-to-copy Chinese names/dishes, map links, and one-click on-demand street-level storefront (门头) photo galleries.",
    },
    async () => ({
      contents: [
        {
          uri: EXPLORER_UI_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: buildExplorerUiHtml(),
          _meta: getExplorerUiResourceMeta(env),
        },
      ],
    })
  );

  // 1. search_dianping
  registerAppTool(
    server,
    "search_dianping",
    {
      title: "Search Dianping Places",
      description:
        "Search Dianping (大众点评) for restaurants, cafes, bars, shopping malls, boutiques, vintage stores, massage/spa, hotels, and local spots in China (or overseas cities). Combines official Dianping dish popularity rankings, Must-Eat lists, search discovery, strict city verification, live shop enrichment, and address unmasking. Accepts English or Chinese queries. Renders inline visual cards where supported, and supports follow-up storefront (门头) lookups via `get_shop_storefront`.",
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
      _meta: EXPLORER_UI_TOOL_META,
    },
    async (args) => {
      try {
        const rawResult = await searchDianpingPlaces({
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

        if (!rawResult.configured) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `${rawResult.error}\n\n${rawResult.setupInstructions}\n\n<json>\n${JSON.stringify(rawResult, null, 2)}\n</json>`,
              },
            ],
          };
        }

        const result = attachWidgetUrls(rawResult, env);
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
            ? result.places.map((p, i) => formatPlaceSummary(p, i, env)).join("\n\n")
            : "_No matching venues found for that query._";

        const guidesMd =
          result.relatedGuides?.length > 0
            ? `\n\n### Related Dianping Lists & Guides\n${result.relatedGuides
                .slice(0, 5)
                .map((g) => `- [${g.title}](${g.url})${g.snippet ? ` — ${g.snippet}` : ""}`)
                .join("\n")}`
            : "";

        const storefrontPromptNote =
          result.places.length > 0
            ? "\n\n_Storefront photos (`门头`) are available on demand via `get_shop_storefront` — ask the user if they'd like to see the street-level storefront for any result by number or name._"
            : "";

        return buildTextResult(`${header}\n\n${placesMd}${guidesMd}${storefrontPromptNote}`, result, {
          includeStructured: true,
        });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `search_dianping failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 2. get_dianping_shop
  registerAppTool(
    server,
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
      _meta: EXPLORER_UI_TOOL_META,
    },
    async ({ shop }) => {
      try {
        const rawPlace = await fetchDianpingShop(shop, { fetchImpl, respectCooldown: false });
        const place = attachWidgetUrls(rawPlace, env);
        const md = `${formatPlaceSummary(place, null, env)}\n\n_Want to see the street-level storefront photo (\`门头\`)? Call \`get_shop_storefront\` with this venue's name._`;
        return buildTextResult(md, place, { includeStructured: true });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `get_dianping_shop failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 3. get_shop_storefront (on-demand street-level 门头 photos)
  registerAppTool(
    server,
    "get_shop_storefront",
    {
      title: "Get Shop Storefront Photos (门头)",
      description:
        "Fetch street-level storefront / exterior entrance photos (`门头`) for a specific restaurant, cafe, or shop on demand so travelers can recognize the entrance when walking down the street. Use this whenever the user asks to see the storefront of one or more search results.",
      inputSchema: {
        shopName: z
          .string()
          .min(1)
          .describe("Venue name, preferably the Chinese name from search results (e.g., '莱莱小笼(天津路店)' or '四季民福烤鸭店(故宫店)')."),
        city: z
          .string()
          .optional()
          .default("Shanghai")
          .describe("City in English or Chinese (e.g., 'Shanghai', 'Beijing', 'Chengdu'). Defaults to Shanghai."),
        neighborhood: z
          .string()
          .optional()
          .default("")
          .describe("Optional neighborhood or street hint to pinpoint the exact branch (e.g., '南京东路', 'French Concession')."),
        shopId: z
          .string()
          .optional()
          .default("")
          .describe("Optional Dianping shop ID if known (used to attach direct Dianping links)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .default(4)
          .describe("Number of storefront photos to return (1-6, default 4)."),
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
      _meta: EXPLORER_UI_TOOL_META,
    },
    async (args) => {
      try {
        const result = await fetchShopStorefront({
          shopName: args.shopName,
          city: args.city,
          neighborhood: args.neighborhood,
          shopId: args.shopId,
          limit: args.limit,
          env,
          fetchImpl,
        });

        if (!result.ok && result.configured === false) {
          return {
            isError: true,
            content: [{ type: "text", text: `${result.error}\n\n<json>\n${JSON.stringify(result, null, 2)}\n</json>` }],
          };
        }

        const photoLines =
          result.photos.length > 0
            ? result.photos
                .map((p, i) => {
                  const linkBits = [];
                  if (p.sourcePageUrl) linkBits.push(`[Source](${p.sourcePageUrl})`);
                  if (p.imageUrl) linkBits.push(`[Direct Image](${p.imageUrl})`);
                  return [
                    `#### ${i + 1}. ${p.title}`,
                    `![${result.shopName} storefront ${i + 1}](${p.displayUrl})`,
                    linkBits.length ? `- ${linkBits.join(" · ")}` : null,
                  ]
                    .filter(Boolean)
                    .join("\n");
                })
                .join("\n\n")
            : `_No storefront photos found for "${args.shopName}". Try [Google Images](${result.links?.googleImages || "https://images.google.com"})._`;

        const md = [
          `## Storefront Photos (门头): ${result.shopName}`,
          `- City: ${result.city?.en || args.city}${result.city?.zh ? ` (${result.city.zh})` : ""}${result.neighborhood ? ` | Area: ${result.neighborhood}` : ""} | Found: ${result.count} photo(s)`,
          result.links?.googleImages ? `- More photos: [Google Images](${result.links.googleImages})` : null,
          "",
          photoLines,
        ]
          .filter((l) => l !== null)
          .join("\n");

        return buildTextResult(md, result, { includeStructured: true });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `get_shop_storefront failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 4. compare_dianping_shops
  registerAppTool(
    server,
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
      _meta: EXPLORER_UI_TOOL_META,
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

        const payload = attachWidgetUrls({ count: resolvedList.length, shops: resolvedList }, env);
        const rows = payload.shops.map((p) => {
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
          ...payload.shops.map((p, i) => formatPlaceSummary(p, i, env)),
          "",
          "_Ask the user if they'd like to see the storefront photo (`门头`) for any of these places via `get_shop_storefront`._",
        ].join("\n");

        return buildTextResult(table, payload, { includeStructured: true });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `compare_dianping_shops failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 5. search_dianping_lists
  registerAppTool(
    server,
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
      _meta: EXPLORER_UI_TOOL_META,
    },
    async (args) => {
      try {
        const rawResult = await searchDianpingLists({
          city: args.city,
          topic: args.topic,
          neighborhood: args.neighborhood,
          limit: args.limit,
          env,
          fetchImpl,
        });

        if (rawResult.error && !rawResult.listsAndGuides.length && !rawResult.featuredShops.length) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `${rawResult.error}\n\n${rawResult.setupInstructions || ""}\n\n<json>\n${JSON.stringify(rawResult, null, 2)}\n</json>`,
              },
            ],
          };
        }

        const result = attachWidgetUrls(rawResult, env);
        const shopLines = result.featuredShops.length
          ? `### Official Ranked Places (${result.featuredShops.length})\n\n${result.featuredShops
              .map((s, i) => formatPlaceSummary(s, i, env))
              .join("\n\n")}`
          : "_No hydrated list shops returned._";

        const guideLines = result.listsAndGuides.length
          ? `\n\n### Official Lists & Guides\n${result.listsAndGuides
              .map((g, i) => `${i + 1}. **[${g.title}](${g.url})** (${g.kind})${g.snippet ? ` — ${g.snippet}` : ""}`)
              .join("\n")}`
          : "";

        const storefrontPromptNote =
          result.featuredShops.length > 0
            ? "\n\n_Storefront photos (`门头`) are available on demand via `get_shop_storefront` — ask the user if they'd like to see the street-level storefront for any result by number or name._"
            : "";

        const md = `## Dianping Lists & Rankings: ${result.city.en} (${result.city.zh || result.city.en}) — "${args.topic}"\n\n${shopLines}${guideLines}${storefrontPromptNote}`;
        return buildTextResult(md, result, { includeStructured: true });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `search_dianping_lists failed: ${err?.message || String(err)}` }],
        };
      }
    }
  );

  // 6. check_dianping_status
  server.registerTool(
    "check_dianping_status",
    {
      title: "Check Dianping MCP Status & Supported Cities",
      description:
        "Inspect which search providers are configured, check MCP Apps UI & storefront photo availability, check rate-limit cooldown state and MCP auth status, and list built-in supported cities.",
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
        version: SERVER_VERSION,
        configuredProviders: status.providers,
        searchReady: status.providers.length > 0,
        officialRankingsReady: true,
        shopLinkLookupReady: true,
        storefrontPhotosReady: Boolean(env.SERPER_API_KEY?.trim()),
        mcpAppsUiReady: true,
        uiResourceUri: EXPLORER_UI_URI,
        liveShopRateLimitCooldown: shopCooldown,
        authEnabled: Boolean(env.MCP_AUTH_TOKEN?.trim()),
        resolvedCity,
        builtInCityCount: cities.length,
        builtInCities: cities.map((c) => `${c.en} (${c.zh}${c.id ? `, id=${c.id}` : ""})`),
      };

      const md = [
        `## Dianping MCP Server Status (v${SERVER_VERSION})`,
        `- Search Providers Configured: ${status.providers.length > 0 ? status.providers.join(", ") : "None (add SERPER_API_KEY, TAVILY_API_KEY, or BRAVE_API_KEY in Vercel)"}`,
        `- Official Dianping Dish Rankings & Must-Eat Lists: Always Ready (no key required for built-in cities)`,
        `- Inline Visual Cards (MCP Apps \`ui://\`): Enabled (\`${EXPLORER_UI_URI}\`)`,
        `- On-Demand Storefront Photos (\`get_shop_storefront\`): ${payload.storefrontPhotosReady ? "Ready (Serper Images)" : "Requires SERPER_API_KEY"}`,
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
