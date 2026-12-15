#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import mcpHandler from "../api/mcp.js";
import healthHandler from "../api/health.js";
import searchHandler from "../api/search.js";
import shopHandler from "../api/shop.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const PORT = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

    if (pathname === "/api/mcp" || pathname === "/mcp") {
      await mcpHandler(req, res);
      return;
    }
    if (pathname === "/api/health" || pathname === "/health") {
      await healthHandler(req, res);
      return;
    }
    if (pathname === "/api/search") {
      await searchHandler(req, res);
      return;
    }
    if (pathname === "/api/shop") {
      await shopHandler(req, res);
      return;
    }

    if (pathname === "/" || pathname === "/index.html") {
      const html = await fs.readFile(path.join(PUBLIC_DIR, "index.html"), "utf8");
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
      return;
    }

    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Not found" }));
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: err?.message || "Internal server error" }));
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`dianping-mcp dev server listening on http://127.0.0.1:${PORT}`);
  console.log(`  Web UI:      http://127.0.0.1:${PORT}/`);
  console.log(`  MCP URL:     http://127.0.0.1:${PORT}/api/mcp`);
  console.log(`  Health check:http://127.0.0.1:${PORT}/api/health`);
});
