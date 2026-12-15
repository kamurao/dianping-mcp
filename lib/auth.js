import crypto from "node:crypto";

/**
 * Verify optional shared bearer token authentication (`MCP_AUTH_TOKEN`).
 * Accepts either `Authorization: Bearer <token>` or `?token=<token>`.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ ok: boolean, error?: string }}
 */
export function verifyAuth(req, env = process.env) {
  const expected = env.MCP_AUTH_TOKEN?.trim();
  if (!expected) {
    return { ok: true };
  }

  let provided = "";
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization;
  if (typeof authHeader === "string" && /^Bearer\s+/i.test(authHeader)) {
    provided = authHeader.replace(/^Bearer\s+/i, "").trim();
  }

  if (!provided && req?.url) {
    try {
      const url = new URL(req.url, "http://localhost");
      provided = url.searchParams.get("token")?.trim() || "";
    } catch {
      // Ignore malformed URL and fail auth cleanly below.
    }
  }

  if (!provided) {
    return { ok: false, error: "Unauthorized: missing MCP_AUTH_TOKEN" };
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return { ok: false, error: "Unauthorized: invalid token" };
  }

  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, error: "Unauthorized: invalid token" };
  }

  return { ok: true };
}

/**
 * Apply permissive CORS headers required by remote MCP clients and browser tools.
 *
 * @param {import("node:http").ServerResponse} res
 */
export function applyCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Accept"
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}
