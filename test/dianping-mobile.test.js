import test from "node:test";
import assert from "node:assert/strict";
import {
  clearShopCache,
  extractShopId,
  extractXhrCache,
  fetchDianpingShop,
  isAllowedDianpingHost,
  parseMobileShopHtml,
  resolveShopId,
} from "../lib/dianping-mobile.js";

function makeMobileHtml(xhrCacheObj, extraTitle = "【测试商户】- 大众点评网", extraBody = "") {
  const json = JSON.stringify(xhrCacheObj);
  return `<!DOCTYPE html><html><head><title>${extraTitle}</title></head><body>
  <script>window.__xhrCache__ = ${json}; console.log("ok");</script>
  ${extraBody}
  </body></html>`;
}

test("extractShopId extracts numeric and alphanumeric IDs from IDs, subpages, and share text", () => {
  assert.equal(extractShopId("1445650343"), "1445650343");
  assert.equal(extractShopId("H2xSDIflTFu0QhLh"), "H2xSDIflTFu0QhLh");
  assert.equal(extractShopId("https://m.dianping.com/shop/1445650343?msource=applemaps"), "1445650343");
  assert.equal(extractShopId("https://www.dianping.com/shop/l477orPQSurb5xKJ/photos?pg=42"), "l477orPQSurb5xKJ");
  assert.equal(
    extractShopId("快来看这家店：https://www.dianping.com/shop/k8fHHqjr3MKYg8FX/review_all 很好吃"),
    "k8fHHqjr3MKYg8FX"
  );

  // Rejects reserved words and non-IDs
  assert.equal(extractShopId("hotpot"), null);
  assert.equal(extractShopId("photos"), null);
  assert.equal(extractShopId("123"), null);
  assert.equal(extractShopId("https://www.dianping.com/shanghai/ch10"), null);
});

test("isAllowedDianpingHost prevents SSRF on arbitrary hosts", () => {
  assert.equal(isAllowedDianpingHost("dpurl.cn"), true);
  assert.equal(isAllowedDianpingHost("m.dianping.com"), true);
  assert.equal(isAllowedDianpingHost("dianping.com"), true);
  assert.equal(isAllowedDianpingHost("verify.meituan.com"), true);
  assert.equal(isAllowedDianpingHost("169.254.169.254"), false);
  assert.equal(isAllowedDianpingHost("localhost"), false);
  assert.equal(isAllowedDianpingHost("evil-dianping.com"), false);
});

test("resolveShopId follows dpurl.cn short link redirects on allowlisted hosts only", async () => {
  const mockFetch = async (url) => {
    if (url.startsWith("https://dpurl.cn/")) {
      return new Response("", {
        status: 302,
        headers: { location: "https://m.dianping.com/shop/1445650343?utm_source=share" },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const resolved = await resolveShopId("快来看看 https://dpurl.cn/abc123", mockFetch);
  assert.equal(resolved, "1445650343");

  await assert.rejects(
    () => resolveShopId("http://127.0.0.1:8080/secret", mockFetch),
    /Disallowed host/
  );
});

test("extractXhrCache handles trailing JS, nested braces, and braces inside strings", () => {
  const html = `<script>
    var a = 1;
    window.__xhrCache__ = {"shop":{"name":"Test {Braces} \\"} Store","nested":{"k":1}}};
    window.__other__ = { bad: true };
  </script>`;
  const parsed = extractXhrCache(html);
  assert.deepEqual(parsed, {
    shop: { name: 'Test {Braces} "} Store', nested: { k: 1 } },
  });
});

test("parseMobileShopHtml extracts open food shop, closed shop, and non-food store accurately", () => {
  const openHtml = makeMobileHtml({
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?id=1": {
      data: {
        id: 1445650343,
        name: "卿庭·鲜货火锅",
        branchName: "上海首店",
        categoryName: "火锅",
        regionName: "静安寺商圈",
        cityId: 1,
        shopPowerRate: "4.7",
        avgPrice: 130,
        priceText: "¥130/人",
        address: "愚园路68******",
        bizStatusTime: { bizStatus: "营业中" },
        shopExtraInfo: { shopExtraInfos: [{ name: "营业时间", value: "周一至周日\n11:00-22:00" }] },
        scoreTextList: ["口味:4.7", "环境:4.7", "服务:4.7"],
        rank: { title: "静安寺商圈火锅打卡人气榜 · 第5名" },
        picCountStr: "10万+",
        hasDeals: true,
        taxi: {
          url: "dianping://web?url=https%3A%2F%2Fdache.meituan.com%2F%3FpoiLat%3D31.22569%26poiLng%3D121.4469",
        },
      },
    },
    "GET_//m.dianping.com/wxmapi/shop/shopinfo?id=1": {
      data: {
        shopInfo: {
          shopName: "卿庭·鲜货火锅(上海首店)",
          dishTags: {
            dishTags: [{ dishName: "鲜切黄牛吊龙", recommendCount: 275, picUrl: "https://example.com/a.jpg" }],
          },
        },
      },
    },
    "GET_//m.dianping.com/api/dzviewscene/dealshelf/dealfilterlist?id=1": {
      data: { msg: { totalCount: 2 } },
    },
  });

  const openShop = parseMobileShopHtml(openHtml, "1445650343");
  assert.equal(openShop.name, "卿庭·鲜货火锅(上海首店)");
  assert.equal(openShop.rating, 4.7);
  assert.equal(openShop.avgPriceCny, 130);
  assert.equal(openShop.status, "Open");
  assert.equal(openShop.isClosed, false);
  assert.equal(openShop.addressMasked, true);
  assert.equal(openShop.openingHours, "周一至周日 11:00-22:00");
  assert.equal(openShop.services.dealsCount, 2);
  assert.equal(openShop.topDishes[0].name, "鲜切黄牛吊龙");
  assert.ok(openShop.coordinates.gcj02.lat === 31.22569);
  assert.ok(openShop.links.googleMaps.includes("google.com/maps"));

  const closedHtml = makeMobileHtml({
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?id=2": {
      data: {
        name: "楠火锅上海",
        branchName: "旗舰店",
        shopPowerRate: null,
        shopPower: 0,
        bizStatusTime: { bizStatus: "已关门" },
      },
    },
  });
  const closedShop = parseMobileShopHtml(closedHtml, "k8fHHqjr3MKYg8FX");
  assert.equal(closedShop.isClosed, true);
  assert.equal(closedShop.status, "Permanently Closed");
  assert.equal(closedShop.rating, null);

  const retailHtml = makeMobileHtml({
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?id=3": {
      data: {
        name: "DIDPAN",
        branchName: "上海久光中心店",
        categoryName: "服装",
        regionName: "大宁地区",
        shopPowerRate: "3.8",
        priceText: "",
        bizStatusTime: null,
      },
    },
  });
  const retailShop = parseMobileShopHtml(retailHtml, "1524177248");
  assert.equal(retailShop.category, "服装");
  assert.equal(retailShop.rating, 3.8);
  assert.equal(retailShop.isClosed, false);
  assert.equal(retailShop.status, "Unknown");

  assert.throws(
    () => parseMobileShopHtml("<html><body>https://verify.meituan.com/v2/app/general_page</body></html>", "12345"),
    (err) => err.code === "verification_required"
  );
});

test("fetchDianpingShop caches successful fetches and retries once on socket reset", async () => {
  clearShopCache();
  let calls = 0;
  const html = makeMobileHtml({
    "GET_//mapi.dianping.com/mapi/base/unify/shop.bin?x=1": {
      data: { name: "Retry Store", shopPowerRate: "4.6", bizStatusTime: { bizStatus: "营业中" } },
    },
  });

  const mockFetch = async () => {
    calls++;
    if (calls === 1) {
      const err = new Error("fetch failed");
      err.cause = { code: "ECONNRESET" };
      throw err;
    }
    return new Response(html, { status: 200 });
  };

  const first = await fetchDianpingShop("1445650343", { fetchImpl: mockFetch });
  assert.equal(first.name, "Retry Store");
  assert.equal(first.cached, false);
  assert.equal(calls, 2);

  const second = await fetchDianpingShop("1445650343", { fetchImpl: mockFetch });
  assert.equal(second.cached, true);
  assert.equal(calls, 2);
});
