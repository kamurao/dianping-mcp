import { applyCorsHeaders, verifyAuth } from "../lib/auth.js";
import { getConfiguredProviders } from "../lib/search-providers.js";

export default async function handler(req, res) {
  applyCorsHeaders(res);
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const auth = verifyAuth(req);
  const status = getConfiguredProviders();

  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(
    JSON.stringify({
      ok: true,
      name: "dianping-mcp",
      version: "2.1.0",
      mcpApps: true,
      providers: status.providers,
      hasSearchApi: status.hasSearchApi,
      hasDianpingCookie: status.hasDianpingCookie,
      authEnabled: Boolean(process.env.MCP_AUTH_TOKEN?.trim()),
      authorized: auth.ok,
      endpoints: {
        mcp: "/api/mcp",
        mcpAlias: "/mcp",
        search: "/api/search",
        shop: "/api/shop",
        storefront: "/api/storefront",
        img: "/api/img",
      },
    })
  );
}
