import { applyCorsHeaders, verifyAuth } from "../lib/auth.js";
import { searchDianpingLists, searchDianpingPlaces } from "../lib/search-providers.js";

export default async function handler(req, res) {
  applyCorsHeaders(res);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Method not allowed. Use GET." }));
    return;
  }

  const auth = verifyAuth(req);
  if (!auth.ok) {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: auth.error }));
    return;
  }

  try {
    const url = new URL(req.url, "http://localhost");
    const mode = url.searchParams.get("mode") || "places";
    const q = (url.searchParams.get("q") || url.searchParams.get("query") || "").trim();
    const city = url.searchParams.get("city") || "Shanghai";
    const neighborhood = url.searchParams.get("neighborhood") || "";
    const category = url.searchParams.get("category") || "";
    const limit = Number(url.searchParams.get("limit") || "10");
    const sortBy = url.searchParams.get("sortBy") || "relevance";
    const includeClosed = url.searchParams.get("includeClosed") === "1" || url.searchParams.get("includeClosed") === "true";

    if (mode === "lists") {
      const result = await searchDianpingLists({
        city,
        topic: q || "必吃榜",
        neighborhood,
        limit,
      });
      res.statusCode = result.configured === false ? 503 : 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(result));
      return;
    }

    if (!q) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Missing required query parameter `q`." }));
      return;
    }

    const result = await searchDianpingPlaces({
      query: q,
      city,
      neighborhood,
      category,
      limit,
      sortBy,
      includeClosed,
    });

    res.statusCode = result.configured === false ? 503 : 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: err?.message || "Search failed" }));
  }
}
