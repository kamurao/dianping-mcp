import { applyCorsHeaders, verifyAuth } from "../lib/auth.js";
import { fetchDianpingShop } from "../lib/dianping-mobile.js";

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
    const id = (url.searchParams.get("id") || url.searchParams.get("shop") || url.searchParams.get("url") || "").trim();

    if (!id) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Missing required query parameter `id` (or `url`)." }));
      return;
    }

    const shop = await fetchDianpingShop(id);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(shop));
  } catch (err) {
    const status = err?.code === "verification_required" ? 503 : err?.code === "not_found" ? 404 : 400;
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: err?.message || "Failed to inspect Dianping shop", code: err?.code || "error" }));
  }
}
