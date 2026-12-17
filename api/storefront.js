import { applyCorsHeaders, verifyAuth } from "../lib/auth.js";
import { fetchShopStorefront } from "../lib/storefront.js";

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
    const shopName = (url.searchParams.get("name") || url.searchParams.get("shopName") || "").trim();
    const city = url.searchParams.get("city") || "Shanghai";
    const neighborhood = url.searchParams.get("neighborhood") || "";
    const shopId = url.searchParams.get("shopId") || "";
    const limit = Number(url.searchParams.get("limit") || "4");

    if (!shopName) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Missing required query parameter `name`." }));
      return;
    }

    const result = await fetchShopStorefront({
      shopName,
      city,
      neighborhood,
      shopId,
      limit,
    });

    res.statusCode = result.configured === false ? 503 : 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: err?.message || "Storefront lookup failed" }));
  }
}
