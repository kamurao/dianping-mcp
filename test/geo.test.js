import test from "node:test";
import assert from "node:assert/strict";
import { buildPlaceLinks, extractCoordsFromDianpingUrl, gcj02ToWgs84, isInChina } from "../lib/geo.js";

test("gcj02ToWgs84 accurately converts Shanghai GCJ-02 coordinates and passes through outside China", () => {
  // Known Shanghai Jing'an point (GCJ-02 ~31.22569, 121.4469)
  const wgs = gcj02ToWgs84(31.22569, 121.4469);
  assert.ok(wgs);
  assert.ok(Math.abs(wgs.lat - 31.2277) < 0.004);
  assert.ok(Math.abs(wgs.lng - 121.4424) < 0.004);
  assert.ok(wgs.lat !== 31.22569 && wgs.lng !== 121.4469);

  // Tokyo should pass through unchanged
  assert.equal(isInChina(35.6762, 139.6503), false);
  assert.deepEqual(gcj02ToWgs84(35.6762, 139.6503), { lat: 35.6762, lng: 139.6503 });

  // Invalid / zero coordinates return null
  assert.equal(gcj02ToWgs84(0, 0), null);
  assert.equal(gcj02ToWgs84(NaN, 121.4), null);
});

test("extractCoordsFromDianpingUrl handles double-encoded taxi and skipUrl strings", () => {
  const doubleEncoded =
    "dianping://web?url=https%3A%2F%2Fdache.meituan.com%2Fent%2Fdache%2Fhome%3FpoiLat%3D31.22569%26poiLng%3D121.4469%26shopId%3D1445650343";
  assert.deepEqual(extractCoordsFromDianpingUrl(doubleEncoded), { lat: 31.22569, lng: 121.4469 });

  const zeroCoords = "https://dache.meituan.com?poiLat=0&poiLng=0";
  assert.equal(extractCoordsFromDianpingUrl(zeroCoords), null);
  assert.equal(extractCoordsFromDianpingUrl(null), null);
});

test("buildPlaceLinks creates Dianping and map links when coordinates are present", () => {
  const withCoords = buildPlaceLinks("1445650343", "卿庭火锅", { lat: 31.22569, lng: 121.4469 });
  assert.equal(withCoords.dianpingWeb, "https://m.dianping.com/shop/1445650343");
  assert.equal(withCoords.dianpingDesktop, "https://www.dianping.com/shop/1445650343");
  assert.equal(withCoords.dianpingApp, "dianping://shopinfo?id=1445650343");
  assert.ok(withCoords.appleMaps.includes("ll=31.22569,121.4469"));
  assert.ok(withCoords.amap.includes("position=121.4469,31.22569"));
  assert.ok(withCoords.googleMaps.startsWith("https://www.google.com/maps/search/?api=1&query="));

  const withoutCoords = buildPlaceLinks("1445650343", "Test");
  assert.equal(withoutCoords.appleMaps, undefined);
  assert.equal(withoutCoords.googleMaps, undefined);
});
