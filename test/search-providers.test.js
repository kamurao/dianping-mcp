import test from "node:test";
import assert from "node:assert/strict";
import { clearListCache } from "../lib/dianping-lists.js";
import { clearShopCache } from "../lib/dianping-mobile.js";
import {
  getConfiguredProviders,
  isRelevantDishListTitle,
  parseDianpingSearchHit,
  searchDianpingLists,
  searchDianpingPlaces,
} from "../lib/search-providers.js";

function mobileFixture(name, rating, avgPrice, bizStatus = "营业中", cityId = 1) {
  const xhr = {
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?x=1": {
      data: {
        name,
        categoryName: "火锅",
        regionName: "静安寺",
        cityId,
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

function dishRankingFixture(cityId, cityName, dishName, shops) {
  const state = {
    _context: {
      pageInitData: {
        cityInfo: { cityId, cityName },
        spuInfo: { name: dishName },
        shopData: { shopCount: shops.length, shoplist: shops },
      },
    },
  };
  return `<!doctype html><html><script>window.PAGE_INITIAL_STATE = ${JSON.stringify(state)};</script></html>`;
}

function mustEatFixture(cityId, cityName, shops) {
  const state = {
    baseInfo: { cityId, cityName },
    filter: { regionList: [] },
    shopInfo: { shopIds: shops.map((s) => s.shopId), shopList: shops },
  };
  return `<!doctype html><html><script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};</script></html>`;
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

test("parseDianpingSearchHit cleans SEO titles, detects garbage titles, and extracts metadata from snippets", () => {
  const clean = parseDianpingSearchHit(
    {
      title: "【莱莱小笼(天津路店)】电话_地址_价格_营业时间 -上海-大众点评网",
      snippet: "评分4.8分 人均¥55 静安寺商圈 大众点评必吃榜 共1200张图片",
    },
    "111222"
  );
  assert.equal(clean.name, "莱莱小笼(天津路店)");
  assert.equal(clean.hasGarbageTitle, false);
  assert.equal(clean.explicitCityZh, "上海");
  assert.equal(clean.rating, 4.8);
  assert.equal(clean.avgPriceCny, 55);
  assert.equal(clean.priceText, "¥55/人");
  assert.equal(clean.isClosed, false);

  const trailingTuan = parseDianpingSearchHit(
    {
      title: "VMSSS VINTAGE中古店- 静安寺商圈奢侈品团购",
      snippet: "",
    },
    "555666"
  );
  assert.equal(trailingTuan.name, "VMSSS VINTAGE中古店");

  const garbage = parseDianpingSearchHit(
    {
      title: "营业时间_nullnull团购 - [undefined]",
      snippet: "已关门",
    },
    "333444"
  );
  assert.equal(garbage.hasGarbageTitle, true);
  assert.equal(garbage.isClosed, true);
});

test("isRelevantDishListTitle accepts matching dish rankings and rejects unrelated dishes", () => {
  assert.equal(isRelevantDishListTitle("上海海鲜火锅人气商户排行 - 大众点评", "海鲜火锅", "seafood hotpot"), true);
  assert.equal(isRelevantDishListTitle("成都吐司人气商户排行 - 大众点评", "火锅", "hotpot"), false);
  assert.equal(isRelevantDishListTitle("北京烤鸭人气商户排行", "北京烤鸭", "peking duck"), true);
  assert.equal(isRelevantDishListTitle("上海兰州拉面人气商户排行", "日式拉面", "best ramen"), false);
  assert.equal(isRelevantDishListTitle("北京火锅鸡人气商户排行", "火锅", "hotpot"), false);
});

test("searchDianpingPlaces returns clear setup guidance when zero keys are configured for non-SKU queries", async () => {
  const res = await searchDianpingPlaces({ query: "hotpot", city: "Shanghai", env: {} });
  assert.equal(res.configured, false);
  assert.equal(res.count, 0);
  assert.match(res.setupInstructions, /SERPER_API_KEY/);
});

test("searchDianpingPlaces deduplicates /photos URLs, ignores non-dianping domains, filters closed and wrong-city shops, and sorts by rating", async () => {
  clearShopCache();
  clearListCache();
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
            { title: "Wrong City Store -合肥-大众点评网", link: "https://m.dianping.com/shop/666666", snippet: "hefei" },
            { title: "Sneaky Wrong City Store", link: "https://m.dianping.com/shop/777777", snippet: "looks normal" },
            { title: "Shanghai Hotpot List", link: "https://m.dianping.com/discovery/999888", snippet: "guide" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url === "https://google.serper.dev/places") {
      return new Response(JSON.stringify({ places: [] }), { status: 200 });
    }
    if (url.includes("/shop/111111")) return new Response(mobileFixture("Store A", 4.5, 220, "营业中", 1), { status: 200 });
    if (url.includes("/shop/222222")) return new Response(mobileFixture("Store B", 4.9, 150, "已关门", 1), { status: 200 });
    if (url.includes("/shop/333333")) return new Response(mobileFixture("Store C", 4.8, 95, "营业中", 1), { status: 200 });
    if (url.includes("/shop/777777")) return new Response(mobileFixture("Hefei Store", 4.9, 80, "营业中", 110), { status: 200 });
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
  assert.equal(res.filteredWrongCityCount, 2);
  assert.equal(res.count, 2);
  assert.equal(res.places[0].shopId, "333333");
  assert.equal(res.places[1].shopId, "111111");
  assert.equal(res.relatedGuides.length, 1);
  assert.equal(res.relatedGuides[0].kind, "guide_post");
});

test("searchDianpingPlaces combines official dish rankings with Serper Places address unmasking and supplemental venues", async () => {
  clearShopCache();
  clearListCache();

  const xlbHtml = dishRankingFixture(1, "上海", "小笼包", [
    {
      shopId: "50101",
      rank: 1,
      dishName: "蟹粉小笼",
      recommendCount: 900,
      unmissableShop: true,
      shopinfo: {
        shopId: "50101",
        cityId: 1,
        shopName: "莱莱小笼",
        fiveScore: "4.8",
        avgPrice: "6?",
        mainRegionName: "人民广场",
        favorCount: "10万",
      },
    },
  ]);

  const mockFetch = async (url) => {
    if (url.includes("/dishes/list/c1d10000022")) {
      return new Response(xlbHtml, { status: 200 });
    }
    if (url === "https://google.serper.dev/search") {
      return new Response(JSON.stringify({ organic: [] }), { status: 200 });
    }
    if (url === "https://google.serper.dev/places") {
      return new Response(
        JSON.stringify({
          places: [
            {
              title: "莱莱小笼",
              address: "上海市黄浦区天津路506号",
              latitude: 31.2369,
              longitude: 121.4785,
              rating: 4.6,
              ratingCount: 350,
            },
            {
              title: "佳家汤包(黄河路店)",
              address: "上海市黄浦区黄河路90号",
              latitude: 31.2351,
              longitude: 121.4712,
              rating: 4.5,
              ratingCount: 820,
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/shop/50101")) {
      // Simulate rate limit cooldown to prove official ranking + Places still succeeds gracefully!
      return new Response("", {
        status: 302,
        headers: { location: "https://verify.meituan.com/v2/app/general_page" },
      });
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await searchDianpingPlaces({
    query: "xiaolongbao",
    city: "Shanghai",
    neighborhood: "People's Square",
    limit: 5,
    env: { SERPER_API_KEY: "test-key" },
    fetchImpl: mockFetch,
  });

  assert.equal(res.count, 2);
  assert.equal(res.places[0].shopId, "50101");
  assert.equal(res.places[0].mustEat, true);
  assert.equal(res.places[0].unmaskedAddress, "上海市黄浦区天津路506号");
  assert.equal(res.places[0].googleRating, 4.6);
  assert.equal(res.places[1].dataSource, "google_places");
  assert.equal(res.places[1].name, "佳家汤包(黄河路店)");
  assert.ok(res.sourcesUsed.includes("dish_ranking"));
  assert.ok(res.sourcesUsed.includes("google_places_enrichment"));
  assert.ok(res.sourcesUsed.includes("google_places_supplement"));
});

test("searchDianpingPlaces fails over cleanly when DIANPING_COOKIE triggers verification", async () => {
  clearShopCache();
  clearListCache();
  const mockFetch = async (url) => {
    if (url.startsWith("https://www.dianping.com/search/")) {
      return new Response("", {
        status: 302,
        headers: { location: "https://verify.meituan.com/v2/app/general_page" },
      });
    }
    if (url.includes("/dishes/list/")) {
      return new Response("<html></html>", { status: 404 });
    }
    if (url === "https://api.tavily.com/search") {
      return new Response(
        JSON.stringify({
          results: [{ title: "Tavily Shop", url: "https://m.dianping.com/shop/444444", content: "Great food" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/shop/444444")) return new Response(mobileFixture("Tavily Shop", 4.7, 110, "营业中", 4), { status: 200 });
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

test("searchDianpingLists works with zero Search API keys for Chinese cities and merges Brave Search guides/shops", async () => {
  clearShopCache();
  clearListCache();

  // 1. Zero-key official Must-Eat hydration for Shanghai
  const zeroKeyRes = await searchDianpingLists({
    city: "Shanghai",
    topic: "must eat",
    env: {},
    fetchImpl: async (url) => {
      if (url.includes("musteat2023")) {
        return new Response(
          mustEatFixture(1, "上海", [
            {
              shopId: "91001",
              shopName: "上海老字号必吃店",
              fiveScore: "4.8",
              price: 88,
              mainCategoryName: "本帮菜",
              mainRegionName: "静安寺",
            },
          ]),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    },
  });

  assert.equal(zeroKeyRes.configured, true);
  assert.equal(zeroKeyRes.featuredShops.length, 1);
  assert.equal(zeroKeyRes.featuredShops[0].mustEat, true);
  assert.equal(zeroKeyRes.listsAndGuides[0].kind, "must_eat_list");

  // 2. Brave Search API separates guides and shops when direct Must-Eat returns empty
  clearListCache();
  const mockFetch = async (url) => {
    if (url.includes("musteat2023")) {
      return new Response("<html></html>", { status: 404 });
    }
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
    if (url.includes("/shop/555555")) return new Response(mobileFixture("Brave Shop", 4.6, 88, "营业中", 8), { status: 200 });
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
