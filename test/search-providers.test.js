import test from "node:test";
import assert from "node:assert/strict";
import { clearShopCache } from "../lib/dianping-mobile.js";
import { getConfiguredProviders, searchDianpingLists, searchDianpingPlaces } from "../lib/search-providers.js";

function mobileFixture(name, rating, avgPrice, bizStatus = "营业中") {
  const xhr = {
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?x=1": {
      data: {
        name,
        categoryName: "火锅",
        regionName: "静安寺",
        shopPowerRate: String(rating),
        avgPrice,
        priceText: `¥${avgPrice}/人`,
        address: "测试路10******",
        bizStatusTime: { bizStatus },
        scoreTextList: ["口味:4.8", "环境:4.7", "服务:4.8"],
      },
    },
  };
  return `<!doctype html><html><title>【${name}】</title><script>window.__xhrCache__ = ${JSON.stringify(xhr)};</script></html>`;
}

test("getConfiguredProviders respects priority and DIANPING_PREFER_COOKIE", () => {
  assert.deepEqual(getConfiguredProviders({}).providers, []);
  assert.deepEqual(
    getConfiguredProviders({ SERPER_API_KEY: "s", TAVILY_API_KEY: "t", DIANPING_COOKIE: "c" }).providers,
    ["serper", "tavily", "dianping_cookie"]
  );
  assert.deepEqual(
    getConfiguredProviders({ SERPER_API_KEY: "s", DIANPING_COOKIE: "c", DIANPING_PREFER_COOKIE: "1" }).providers,
    ["dianping_cookie", "serper"]
  );
});

test("searchDianpingPlaces returns clear setup guidance when zero keys are configured", async () => {
  const res = await searchDianpingPlaces({ query: "hotpot", city: "Shanghai", env: {} });
  assert.equal(res.configured, false);
  assert.equal(res.count, 0);
  assert.match(res.setupInstructions, /SERPER_API_KEY/);
});

test("searchDianpingPlaces deduplicates /photos URLs, ignores non-dianping domains, filters closed shops, and sorts by rating", async () => {
  clearShopCache();
  const serperQueries = [];
  const mockFetch = async (url, init) => {
    if (url === "https://google.serper.dev/search") {
      const payload = JSON.parse(init.body);
      serperQueries.push(payload.q);
      return new Response(
        JSON.stringify({
          organic: [
            { title: "Unrelated site", link: "https://example.com/shop/999999", snippet: "ignore me" },
            { title: "Store A photos p1", link: "https://www.dianping.com/shop/111111/photos?pg=1", snippet: "s1" },
            { title: "Store A photos p2", link: "https://www.dianping.com/shop/111111/photos?pg=2", snippet: "s2" },
            { title: "Store B closed", link: "https://www.dianping.com/shop/222222", snippet: "s3" },
            { title: "Store C cheap high rating", link: "https://m.dianping.com/shop/333333", snippet: "s4" },
            { title: "Shanghai Hotpot List", link: "https://m.dianping.com/discovery/999888", snippet: "guide" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/shop/111111")) return new Response(mobileFixture("Store A", 4.5, 220), { status: 200 });
    if (url.includes("/shop/222222")) return new Response(mobileFixture("Store B", 4.9, 150, "已关门"), { status: 200 });
    if (url.includes("/shop/333333")) return new Response(mobileFixture("Store C", 4.8, 95), { status: 200 });
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await searchDianpingPlaces({
    query: "hotpot",
    city: "Shanghai",
    sortBy: "rating",
    env: { SERPER_API_KEY: "test-key" },
    fetchImpl: mockFetch,
  });

  assert.ok(serperQueries.length >= 1);
  assert.ok(serperQueries.every((q) => q.startsWith("大众点评 ") && !q.includes("site:")));
  assert.equal(res.providerUsed, "serper");
  assert.equal(res.filteredClosedCount, 1);
  assert.equal(res.count, 2);
  assert.equal(res.places[0].shopId, "333333");
  assert.equal(res.places[1].shopId, "111111");
  assert.equal(res.relatedGuides.length, 1);
  assert.equal(res.relatedGuides[0].kind, "guide_post");
});

test("searchDianpingPlaces fails over cleanly when DIANPING_COOKIE triggers verification", async () => {
  clearShopCache();
  const mockFetch = async (url) => {
    if (url.startsWith("https://www.dianping.com/search/")) {
      return new Response("", {
        status: 302,
        headers: { location: "https://verify.meituan.com/v2/app/general_page" },
      });
    }
    if (url === "https://api.tavily.com/search") {
      return new Response(
        JSON.stringify({
          results: [{ title: "Tavily Shop", url: "https://m.dianping.com/shop/444444", content: "Great food" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/shop/444444")) return new Response(mobileFixture("Tavily Shop", 4.7, 110), { status: 200 });
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await searchDianpingPlaces({
    query: "dim sum",
    city: "Guangzhou",
    env: {
      DIANPING_COOKIE: "fake=1",
      DIANPING_PREFER_COOKIE: "1",
      TAVILY_API_KEY: "tvly-test",
    },
    fetchImpl: mockFetch,
  });

  assert.equal(res.providerUsed, "tavily");
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /dianping_cookie/);
  assert.equal(res.count, 1);
  assert.equal(res.places[0].name, "Tavily Shop");
});

test("searchDianpingPlaces works with Brave Search API and searchDianpingLists separates guides and shops", async () => {
  clearShopCache();
  const mockFetch = async (url) => {
    if (url.startsWith("https://api.search.brave.com/")) {
      return new Response(
        JSON.stringify({
          web: {
            results: [
              { title: "Chengdu Must-Eat Guide", url: "https://m.dianping.com/an/ranklist/musteat2026", description: "Must eat" },
              { title: "Brave Shop", url: "https://www.dianping.com/shop/555555", description: "Spicy hotpot" },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/shop/555555")) return new Response(mobileFixture("Brave Shop", 4.6, 88), { status: 200 });
    throw new Error(`Unexpected URL ${url}`);
  };

  const listRes = await searchDianpingLists({
    city: "Chengdu",
    topic: "must eat",
    env: { BRAVE_API_KEY: "brave-test" },
    fetchImpl: mockFetch,
  });

  assert.equal(listRes.providerUsed, "brave");
  assert.equal(listRes.listsAndGuides.length, 1);
  assert.equal(listRes.listsAndGuides[0].kind, "ranking_list");
  assert.equal(listRes.featuredShops.length, 1);
  assert.equal(listRes.featuredShops[0].name, "Brave Shop");
});
