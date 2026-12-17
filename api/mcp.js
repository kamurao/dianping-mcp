import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { applyCorsHeaders, verifyAuth } from "../lib/auth.js";
import { createDianpingMcpServer } from "../lib/mcp-server.js";
import { getConfiguredProviders } from "../lib/search-providers.js";

const TOOL_NAMES = [
  "search_dianping",
  "get_dianping_shop",
  "get_shop_storefront",
  "compare_dianping_shops",
  "search_dianping_lists",
  "check_dianping_status",
];

async function readParsedBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === "string") {
      return req.body.trim() ? JSON.parse(req.body) : undefined;
    }
    if (Buffer.isBuffer(req.body)) {
      const text = req.body.toString("utf8").trim();
      return text ? JSON.parse(text) : undefined;
    }
    return req.body;
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return undefined;
  return JSON.parse(text);
}

function sendJsonError(res, statusCode, code, message) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    })
  );
}

/**
 * Create a reusable request handler for both Vercel serverless (`api/mcp.js`)
 * and unit/integration tests (supporting injected `env` and `fetchImpl`).
 */
export function createMcpHttpHandler({ env = process.env, fetchImpl = fetch } = {}) {
  return async function mcpHandler(req, res) {
    applyCorsHeaders(res);
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const auth = verifyAuth(req, env);
    if (!auth.ok) {
      sendJsonError(res, 401, -32001, auth.error || "Unauthorized");
      return;
    }

    if (req.method === "GET") {
      const accept = String(req.headers?.accept || "");
      if (!accept.includes("text/event-stream")) {
        const providerStatus = getConfiguredProviders(env);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({
            name: "dianping-mcp",
            version: "2.1.0",
            transport: "streamable-http",
            stateless: true,
            mcpApps: true,
            endpoint: "/api/mcp",
            status: "ready",
            providers: providerStatus.providers,
            tools: TOOL_NAMES,
          })
        );
        return;
      }

      sendJsonError(res, 405, -32000, "Method Not Allowed: stateless MCP endpoint does not open standalone GET SSE streams.");
      return;
    }

    if (req.method === "DELETE") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, DELETE, OPTIONS");
      sendJsonError(res, 405, -32000, "Method not allowed");
      return;
    }

    let parsedBody;
    try {
      parsedBody = await readParsedBody(req);
    } catch {
      sendJsonError(res, 400, -32700, "Parse error: Invalid JSON");
      return;
    }

    // Ensure Accept satisfies StreamableHTTPServerTransport even for simpler HTTP clients.
    const rawAccept = String(req.headers?.accept || "");
    if (!rawAccept.includes("application/json") || !rawAccept.includes("text/event-stream")) {
      req.headers.accept = "application/json, text/event-stream";
    }

    const server = createDianpingMcpServer({ env, fetchImpl });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      if (!res.headersSent) {
        sendJsonError(res, 500, -32603, err?.message || "Internal server error");
      }
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  };
}

export default createMcpHttpHandler();
