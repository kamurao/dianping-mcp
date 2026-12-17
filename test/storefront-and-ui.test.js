import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { assertSafePublicImageUrl, createImageProxyHandler, isPrivateIp } from "../api/img.js";
import { buildExplorerUiHtml, EXPLORER_UI_URI, getExplorerUiResourceMeta } from "../lib/mcp-app-ui.js";
import {
  buildProxyImageUrl,
  clearStorefrontCache,
  fetchShopStorefront,
  isDirectCspSafeImageUrl,
  scoreStorefrontCandidate,
  toSafeWidgetImageUrl,
} from "../lib/storefront.js";

test("isDirectCspSafeImageUrl and toSafeWidgetImageUrl keep Dianping/Google CDNs direct and proxy third-party hosts", () => {
  assert.equal(isDirectCspSafeImageUrl("https://p0.meituan.net/ugcpic/abc.jpg"), true);
  assert.equal(isDirectCspSafeImageUrl("http://qcloud.dpfile.com/pc/abc.jpg"), true);
  assert.equal(isDirectCspSafeImageUrl("https://sghimages.shobserver.com/foo.jpg"), false);

  assert.equal(
    toSafeWidgetImageUrl("http://qcloud.dpfile.com/pc/abc.jpg"),
    "https://qcloud.dpfile.com/pc/abc.jpg"
  );
  const proxied = toSafeWidgetImageUrl("https://sghimages.shobserver.com/foo.jpg", {
    fallbackUrl: "https://encrypted-tbn0.gstatic.com/images?q=tbn:xyz",
  });
  assert.ok(proxied.startsWith("https://dianping-mcp.vercel.app/api/img?"));
  assert.ok(proxied.includes("u=https%3A%2F%2Fsghimages.shobserver.com%2Ffoo.jpg"));
  assert.ok(proxied.includes("fb=https%3A%2F%2Fencrypted-tbn0.gstatic.com"));

  // Never double-proxy
  assert.equal(buildProxyImageUrl(proxied), proxied);
});

test("scoreStorefrontCandidate prioritizes storefront photos and blocks watermarks/tiny/SVG assets", () => {
  const storefrontScore = scoreStorefrontCandidate(
    {
      title: "莱莱小笼南京东路门头实拍",
      imageUrl: "https://sghimages.shobserver.com/shopfront.jpg",
      imageWidth: 800,
      imageHeight: 500,
    },
    { baseName: "莱莱小笼", cityZh: "上海", neighborhoodZh: "南京东路" }
  );
  const recipeScore = scoreStorefrontCandidate(
    {
      title: "家庭小笼包做法教程",
      imageUrl: "https://example.com/recipe.jpg",
      imageWidth: 400,
      imageHeight: 400,
    },
    { baseName: "莱莱小笼", cityZh: "上海", neighborhoodZh: "" }
  );
  assert.ok(storefrontScore > recipeScore + 40);

  assert.equal(
    scoreStorefrontCandidate(
      { title: "Watermark", imageUrl: "https://image.shutterstock.com/x.jpg", imageWidth: 800, imageHeight: 600 },
      { baseName: "莱莱小笼", cityZh: "上海", neighborhoodZh: "" }
    ),
    -999
  );
  assert.equal(
    scoreStorefrontCandidate(
      { title: "Tiny", imageUrl: "https://example.com/tiny.jpg", imageWidth: 80, imageHeight: 80 },
      { baseName: "莱莱小笼", cityZh: "上海", neighborhoodZh: "" }
    ),
    -999
  );
  assert.equal(
    scoreStorefrontCandidate(
      { title: "Icon", imageUrl: "https://example.com/icon.svg", imageWidth: 400, imageHeight: 400 },
      { baseName: "莱莱小笼", cityZh: "上海", neighborhoodZh: "" }
    ),
    -999
  );
});

test("fetchShopStorefront fetches, ranks, proxies, and caches storefront photos", async () => {
  clearStorefrontCache();
  let calls = 0;
  const mockFetch = async (url, init) => {
    assert.equal(url, "https://google.serper.dev/images");
    calls++;
    const body = JSON.parse(init.body);
    assert.match(body.q, /门头/);
    return new Response(
      JSON.stringify({
        images: [
          {
            title: "莱莱小笼做法食谱",
            imageUrl: "https://blog.example.com/recipe.jpg",
            thumbnailUrl: "https://encrypted-tbn0.gstatic.com/images?q=recipe",
            imageWidth: 600,
            imageHeight: 600,
            link: "https://blog.example.com/1",
          },
          {
            title: "莱莱小笼上海天津路门头招牌",
            imageUrl: "https://sghimages.shobserver.com/lailai-front.jpg",
            thumbnailUrl: "https://encrypted-tbn0.gstatic.com/images?q=front",
            imageWidth: 1000,
            imageHeight: 620,
            source: "上观新闻",
            link: "https://www.shobserver.com/article/1",
          },
        ],
      }),
      { status: 200 }
    );
  };

  const first = await fetchShopStorefront({
    shopName: "莱莱小笼(天津路店)",
    city: "Shanghai",
    neighborhood: "南京东路",
    shopId: "123456",
    env: { SERPER_API_KEY: "test-key" },
    fetchImpl: mockFetch,
  });

  assert.equal(first.ok, true);
  assert.equal(first.mode, "storefront");
  assert.equal(first.cached, false);
  assert.equal(first.count, 2);
  assert.equal(first.photos[0].title, "莱莱小笼上海天津路门头招牌");
  assert.ok(first.photos[0].displayUrl.startsWith("https://dianping-mcp.vercel.app/api/img?"));
  assert.equal(calls, 1);

  // Cache hit
  const second = await fetchShopStorefront({
    shopName: "莱莱小笼(天津路店)",
    city: "Shanghai",
    neighborhood: "南京东路",
    shopId: "123456",
    env: { SERPER_API_KEY: "test-key" },
    fetchImpl: mockFetch,
  });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);

  // Zero key returns graceful error
  const noKey = await fetchShopStorefront({ shopName: "莱莱小笼", city: "Shanghai", env: {} });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.configured, false);
});

test("api/img SSRF guard blocks private/loopback IPs & SVG, proxies JPEG, and falls back to thumbnail on upstream 403", async () => {
  assert.equal(isPrivateIp("127.0.0.1"), true);
  assert.equal(isPrivateIp("169.254.169.254"), true);
  assert.equal(isPrivateIp("10.0.0.5"), true);
  assert.equal(isPrivateIp("192.168.1.1"), true);
  assert.equal(isPrivateIp("::1"), true);
  assert.equal(isPrivateIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);

  await assert.rejects(() => assertSafePublicImageUrl("http://169.254.169.254/latest/meta-data"), /Disallowed private IP/);
  await assert.rejects(() => assertSafePublicImageUrl("http://localhost/secret.jpg"), /Disallowed host/);

  const fakeLookup = async (host) => {
    if (host === "evil-internal.test") return [{ address: "10.0.0.2", family: 4 }];
    return [{ address: "93.184.216.34", family: 4 }];
  };

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const fakeFetch = async (url) => {
    if (url.includes("blocked-hotlink.jpg")) {
      return new Response("Forbidden", { status: 403 });
    }
    if (url.includes("xss.svg")) {
      return new Response("<svg></svg>", { status: 200, headers: { "content-type": "image/svg+xml" } });
    }
    return new Response(jpegBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
  };

  const handler = createImageProxyHandler({ fetchImpl: fakeFetch, lookupImpl: fakeLookup });
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Blocks private DNS target
    const ssrfRes = await fetch(`${baseUrl}/api/img?u=${encodeURIComponent("https://evil-internal.test/a.jpg")}`);
    assert.equal(ssrfRes.status, 502);

    // 2. Blocks SVG
    const svgRes = await fetch(`${baseUrl}/api/img?u=${encodeURIComponent("https://cdn.example.com/xss.svg")}`);
    assert.equal(svgRes.status, 502);

    // 3. Falls back cleanly to fb when primary returns 403
    const fbRes = await fetch(
      `${baseUrl}/api/img?u=${encodeURIComponent("https://cdn.example.com/blocked-hotlink.jpg")}&fb=${encodeURIComponent("https://encrypted-tbn0.gstatic.com/thumb.jpg")}`
    );
    assert.equal(fbRes.status, 200);
    assert.equal(fbRes.headers.get("content-type"), "image/jpeg");
    assert.match(fbRes.headers.get("cache-control") || "", /max-age=86400/);
    const out = Buffer.from(await fbRes.arrayBuffer());
    assert.deepEqual(out, jpegBytes);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("MCP App inline HTML widget has valid JavaScript syntax and proper CSP resourceDomains", () => {
  const html = buildExplorerUiHtml();
  assert.ok(html.includes("ui/initialize"));
  assert.ok(html.includes("ui/notifications/tool-result"));
  assert.ok(html.includes("get_shop_storefront"));
  assert.ok(html.includes("ui/open-link"));

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "Expected inline <script> block");
  // Compile embedded JS to prove zero syntax errors
  assert.doesNotThrow(() => new Function(scriptMatch[1]));

  const meta = getExplorerUiResourceMeta({});
  assert.equal(EXPLORER_UI_URI, "ui://dianping/explorer.html");
  assert.equal(meta.ui.prefersBorder, true);
  assert.ok(meta.ui.csp.resourceDomains.includes("https://dianping-mcp.vercel.app"));
  assert.ok(meta.ui.csp.resourceDomains.includes("https://*.meituan.net"));
  assert.ok(meta.ui.csp.resourceDomains.includes("https://*.dpfile.com"));
});
