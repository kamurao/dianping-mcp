import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMcpHttpHandler } from "../api/mcp.js";
import { clearShopCache } from "../lib/dianping-mobile.js";

function makeMobileHtml(name = "测试鲜货火锅") {
  const xhr = {
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?id=1": {
      data: {
        id: 1445650343,
        name,
        branchName: "上海首店",
        categoryName: "火锅",
        regionName: "静安寺商圈",
        shopPowerRate: "4.7",
        avgPrice: 130,
        priceText: "¥130/人",
        address: "愚园路68******",
        bizStatusTime: { bizStatus: "营业中" },
        scoreTextList: ["口味:4.7", "环境:4.7", "服务:4.7"],
        taxi: {
          url: "dianping://web?url=https%3A%2F%2Fdache.meituan.com%2F%3FpoiLat%3D31.22569%26poiLng%3D121.4469",
        },
      },
    },
    "GET_//m.dianping.com/wxmapi/shop/shopinfo?id=1": {
      data: {
        shopInfo: {
          shopName: `${name}(上海首店)`,
          dishTags: {
            dishTags: [{ dishName: "鲜切黄牛吊龙", recommendCount: 275 }],
          },
        },
      },
    },
  };
  return `<!doctype html><html><title>【${name}】</title><script>window.__xhrCache__ = ${JSON.stringify(xhr)};</script></html>`;
}

async function startTestServer(handler) {
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

test("StreamableHTTP MCP server exposes 6 tools, MCP Apps UI resource, and executes status, shop & storefront lookups", async () => {
  clearShopCache();
  const mockFetch = async (url) => {
    if (url.includes("/shop/1445650343")) {
      return new Response(makeMobileHtml("卿庭·鲜货火锅"), { status: 200 });
    }
    if (url === "https://google.serper.dev/images") {
      return new Response(
        JSON.stringify({
          images: [
            {
              title: "卿庭鲜货火锅上海门头实拍",
              imageUrl: "https://cdn.example.com/front.jpg",
              thumbnailUrl: "https://encrypted-tbn0.gstatic.com/images?q=front",
              imageWidth: 900,
              imageHeight: 600,
              link: "https://example.com/post",
            },
          ],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected fetch ${url}`);
  };

  const handler = createMcpHttpHandler({
    env: { SERPER_API_KEY: "serper-demo" },
    fetchImpl: mockFetch,
  });

  const { server, baseUrl } = await startTestServer(handler);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/api/mcp`));

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "check_dianping_status",
      "compare_dianping_shops",
      "get_dianping_shop",
      "get_shop_storefront",
      "search_dianping",
      "search_dianping_lists",
    ]);

    const searchTool = listed.tools.find((t) => t.name === "search_dianping");
    assert.equal(searchTool._meta?.ui?.resourceUri, "ui://dianping/explorer.html");

    const resources = await client.listResources();
    assert.ok(resources.resources.some((r) => r.uri === "ui://dianping/explorer.html"));

    const uiResource = await client.readResource({ uri: "ui://dianping/explorer.html" });
    assert.equal(uiResource.contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(uiResource.contents[0].text.includes("ui/notifications/tool-result"));
    assert.ok(uiResource.contents[0]._meta?.ui?.csp?.resourceDomains?.includes("https://dianping-mcp.vercel.app"));

    const statusRes = await client.callTool({ name: "check_dianping_status", arguments: { cityQuery: "Chengdu" } });
    const statusText = statusRes.content[0].text;
    assert.match(statusText, /serper/);
    assert.match(statusText, /成都/);
    assert.match(statusText, /ui:\/\/dianping\/explorer\.html/);

    const shopRes = await client.callTool({ name: "get_dianping_shop", arguments: { shop: "1445650343" } });
    const shopText = shopRes.content[0].text;
    assert.match(shopText, /卿庭·鲜货火锅/);
    assert.match(shopText, /4\.7/);
    assert.match(shopText, /鲜切黄牛吊龙/);
    assert.equal(shopRes.structuredContent?.name, "卿庭·鲜货火锅(上海首店)");

    const sfRes = await client.callTool({
      name: "get_shop_storefront",
      arguments: { shopName: "卿庭·鲜货火锅", city: "Shanghai" },
    });
    assert.equal(sfRes.structuredContent?.mode, "storefront");
    assert.equal(sfRes.structuredContent?.count, 1);
    assert.match(sfRes.content[0].text, /!\[卿庭·鲜货火锅 storefront 1\]/);
  } finally {
    await transport.close().catch(() => {});
    await client.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
});

test("MCP endpoint handles OPTIONS CORS, GET info, MCP_AUTH_TOKEN, and pre-parsed Vercel req.body", async () => {
  const secret = "super-secret-token";
  const baseHandler = createMcpHttpHandler({ env: { MCP_AUTH_TOKEN: secret } });

  // Wrap handler to simulate Vercel pre-parsing JSON into `req.body` on `/preparsed`
  const wrappedHandler = async (req, res) => {
    if (req.url.startsWith("/preparsed") && req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      req.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    }
    return baseHandler(req, res);
  };

  const { server, baseUrl } = await startTestServer(wrappedHandler);

  try {
    // 1. CORS OPTIONS works without auth
    const optRes = await fetch(`${baseUrl}/api/mcp`, { method: "OPTIONS" });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get("access-control-allow-origin"), "*");

    // 2. Unauthorized without token
    const unauthRes = await fetch(`${baseUrl}/api/mcp`, { method: "GET" });
    assert.equal(unauthRes.status, 401);

    // 3. GET metadata works with Bearer header
    const getRes = await fetch(`${baseUrl}/api/mcp`, {
      method: "GET",
      headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
    });
    assert.equal(getRes.status, 200);
    const meta = await getRes.json();
    assert.equal(meta.name, "dianping-mcp");
    assert.equal(meta.version, "2.1.0");
    assert.equal(meta.mcpApps, true);
    assert.equal(meta.tools.length, 6);

    // 4. Query param `?token=` works with pre-parsed req.body and minimal Accept header
    const initRes = await fetch(`${baseUrl}/preparsed?token=${secret}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "curl-test", version: "1.0.0" },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const initJson = await initRes.json();
    assert.equal(initJson.result.serverInfo.name, "dianping-mcp");
    assert.equal(initJson.result.serverInfo.version, "2.1.0");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
