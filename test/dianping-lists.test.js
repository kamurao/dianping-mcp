import test from "node:test";
import assert from "node:assert/strict";
import {
  clearListCache,
  extractAssignedJson,
  fetchDishRankingList,
  fetchMustEatList,
  parseCountToNumber,
  parseDianpingPrice,
  parseDishRankingHtml,
  parseMustEatHtml,
} from "../lib/dianping-lists.js";

test("parseDianpingPrice handles exact numbers, masked price bands, and invalid inputs accurately", () => {
  assert.deepEqual(parseDianpingPrice(130), { avgPriceCny: 130, priceBandCny: null, priceText: "¥130/人" });
  assert.deepEqual(parseDianpingPrice("¥95/人"), { avgPriceCny: 95, priceBandCny: null, priceText: "¥95/人" });
  assert.deepEqual(parseDianpingPrice("1??"), {
    avgPriceCny: null,
    priceBandCny: [100, 199],
    priceText: "~¥100–199/人",
  });
  assert.deepEqual(parseDianpingPrice("8?"), {
    avgPriceCny: null,
    priceBandCny: [80, 89],
    priceText: "~¥80–89/人",
  });
  assert.deepEqual(parseDianpingPrice("??"), { avgPriceCny: null, priceBandCny: null, priceText: null });
  assert.deepEqual(parseDianpingPrice(null), { avgPriceCny: null, priceBandCny: null, priceText: null });
});

test("parseCountToNumber parses Chinese 万 counts, commas, and pluses", () => {
  assert.equal(parseCountToNumber("57.4万"), 574000);
  assert.equal(parseCountToNumber("10万+"), 100000);
  assert.equal(parseCountToNumber("7,079"), 7079);
  assert.equal(parseCountToNumber(420), 420);
  assert.equal(parseCountToNumber(""), 0);
});

test("extractAssignedJson extracts balanced JSON safely across nested braces and quoted strings", () => {
  const html = `<script>window.PAGE_INITIAL_STATE = {"a":{"b":"hello } \\"world\\""},"n":3}; window.other = {};</script>`;
  const parsed = extractAssignedJson(html, /window\.PAGE_INITIAL_STATE\s*=\s*\{/);
  assert.deepEqual(parsed, { a: { b: 'hello } "world"' }, n: 3 });
});

test("parseDishRankingHtml parses ranked venues, masked price bands, Must-Eat/Black Pearl flags, and enforces expectedCityId", () => {
  const state = {
    _context: {
      pageInitData: {
        cityInfo: { cityId: 1, cityName: "上海" },
        spuInfo: { name: "小笼包" },
        shopData: {
          shopCount: 20,
          shoplist: [
            {
              shopId: "90001",
              rank: 1,
              dishName: "招牌蟹粉小笼",
              recommendCount: 1850,
              shopDesc: "皮薄馅大汁水足",
              dishDesc: "现包现蒸",
              unmissableShop: true,
              blackPearlShop: false,
              picUrl: "http://img.dianping.com/xlb.jpg",
              shopinfo: {
                shopId: "90001",
                cityId: 1,
                shopName: "莱莱小笼",
                branchName: "天津路店",
                fiveScore: "4.8",
                avgPrice: "6?",
                mainRegionName: "人民广场",
                favorCount: "12.5万",
                shopBackCategoryList: [{ categoryName: "小吃快餐" }],
              },
            },
            {
              shopId: "90002",
              rank: 2,
              dishName: "黑松露小笼",
              recommendCount: 410,
              unmissableShop: false,
              blackPearlShop: true,
              shopinfo: {
                shopId: "90002",
                cityId: 1,
                shopName: "高端本帮菜",
                fiveScore: "4.9",
                avgPrice: "3??",
                mainRegionName: "外滩",
                favorCount: "3.2万",
              },
            },
          ],
        },
      },
    },
  };
  const html = `<html><script>window.PAGE_INITIAL_STATE = ${JSON.stringify(state)};</script></html>`;

  const parsed = parseDishRankingHtml(html, { expectedCityId: 1, sourceUrl: "https://m.dianping.com/dishes/list/c1d10000022" });
  assert.equal(parsed.cityId, 1);
  assert.equal(parsed.dishName, "小笼包");
  assert.equal(parsed.shops.length, 2);

  const first = parsed.shops[0];
  assert.equal(first.name, "莱莱小笼(天津路店)");
  assert.equal(first.rating, 4.8);
  assert.deepEqual(first.priceBandCny, [60, 69]);
  assert.equal(first.priceText, "~¥60–69/人");
  assert.equal(first.mustEat, true);
  assert.equal(first.blackPearl, false);
  assert.equal(first.favorCountNum, 125000);
  assert.equal(first.coverImage, "https://img.dianping.com/xlb.jpg");
  assert.deepEqual(first.highlights, ["皮薄馅大汁水足", "现包现蒸"]);
  assert.equal(first.topDishes[0].name, "招牌蟹粉小笼");
  assert.equal(first.dataSource, "dianping_dish_ranking");

  assert.equal(parsed.shops[1].blackPearl, true);
  assert.equal(parsed.shops[1].priceText, "~¥300–399/人");

  // City mismatch returns empty list
  const wrongCity = parseDishRankingHtml(html, { expectedCityId: 2 });
  assert.equal(wrongCity.shops.length, 0);
});

test("parseMustEatHtml and fetchMustEatList hydrate Must-Eat venues and apply neighborhood regionid filter with caching", async () => {
  clearListCache();

  const makeMustEatHtml = (shops, regions = []) => {
    const state = {
      baseInfo: { cityId: 1, cityName: "上海" },
      filter: {
        regionList: [
          {
            list: [
              {
                subRegions: regions,
              },
            ],
          },
        ],
      },
      shopInfo: {
        shopIds: shops.map((s) => s.shopId),
        shopList: shops,
      },
    };
    return `<html><script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};</script></html>`;
  };

  const baseHtml = makeMustEatHtml(
    [
      {
        shopId: "80001",
        shopName: "上海全城必吃店",
        fiveScore: "4.8",
        price: 120,
        mainCategoryName: "本帮菜",
        mainRegionName: "外滩",
        inRankYearText: "连续6年上榜",
        recommendReasonList: ["老上海味道正宗"],
        shopTags: ['520人推荐"红烧肉"'],
        nearLandmarkList: ["距南京东路站300m"],
        shopIcons: ["booking"],
      },
    ],
    [{ regionId: 812, regionName: "静安寺" }]
  );

  const jinganHtml = makeMustEatHtml(
    [
      {
        shopId: "80002",
        shopName: "静安寺必吃馆",
        fiveScore: "4.9",
        price: 98,
        mainCategoryName: "本帮菜",
        mainRegionName: "静安寺",
        inRankYearText: "2026新上榜",
        recommendReasonList: ["本地人常去"],
        shopTags: ['310人推荐"蟹粉拌面"'],
      },
    ],
    [{ regionId: 812, regionName: "静安寺" }]
  );

  const fetchedUrls = [];
  const mockFetch = async (url) => {
    fetchedUrls.push(url);
    if (url.includes("regionid=812")) return new Response(jinganHtml, { status: 200 });
    return new Response(baseHtml, { status: 200 });
  };

  // First call with neighborhood triggers base + regionid=812
  const regResult = await fetchMustEatList(1, { neighborhoodZh: "静安寺", fetchImpl: mockFetch });
  assert.equal(fetchedUrls.length, 2);
  assert.ok(fetchedUrls[1].includes("regionid=812"));
  assert.equal(regResult.shops.length, 1);
  assert.equal(regResult.shops[0].shopId, "80002");
  assert.equal(regResult.shops[0].mustEat, true);
  assert.equal(regResult.shops[0].avgPriceCny, 98);
  assert.equal(regResult.shops[0].topDishes[0].name, "蟹粉拌面");
  assert.equal(regResult.shops[0].topDishes[0].recommendCount, 310);

  // Second call hits cache with zero extra network calls
  const cachedResult = await fetchMustEatList(1, { neighborhoodZh: "静安寺", fetchImpl: mockFetch });
  assert.equal(fetchedUrls.length, 2);
  assert.equal(cachedResult.shops[0].shopId, "80002");

  // Direct parseMustEatHtml check for booking icon and landmark extraction
  const parsedBase = parseMustEatHtml(baseHtml, { expectedCityId: 1 });
  assert.equal(parsedBase.shops[0].services.hasReserve, true);
  assert.deepEqual(parsedBase.shops[0].nearLandmarks, ["距南京东路站300m"]);
  assert.equal(parsedBase.shops[0].topDishes[0].name, "红烧肉");

  // fetchDishRankingList also caches cleanly
  let dishCalls = 0;
  const dishFetch = async () => {
    dishCalls++;
    return new Response("<html>not a ranking</html>", { status: 200 });
  };
  const emptyDish = await fetchDishRankingList(1, "10000022", { fetchImpl: dishFetch });
  assert.equal(emptyDish.shops.length, 0);
  assert.equal(dishCalls, 1);
});
