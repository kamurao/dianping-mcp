#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createDianpingMcpServer } from "../lib/mcp-server.js";

async function main() {
  const server = createDianpingMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("dianping-mcp stdio error:", err);
  process.exit(1);
});
