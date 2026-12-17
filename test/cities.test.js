import test from "node:test";
import assert from "node:assert/strict";
import {
  buildChineseSearchTerms,
  detectExplicitCityInTitle,
  isFoodOrDrinkQuery,
  isMustEatIntent,
  listCities,
  matchDishRankingSkus,
  resolveCity,
  resolveCityById,
  translateStatus,
  translateSubScores,
} from "../lib/cities.js";

test("resolveCity and resolveCityById resolve English, Chinese, verified IDs, aliases, defaults, and unknown cities", () => {
  assert.deepEqual(resolveCity(undefined), { id: 1, zh: "上海", en: "Shanghai", country: "China" });
  assert.deepEqual(resolveCity("chengdu"), { id: 8, zh: "成都", en: "Chengdu", country: "China" });
  assert.deepEqual(resolveCity("广州市"), { id: 4, zh: "广州", en: "Guangzhou", country: "China" });
  assert.deepEqual(resolveCity("Xi'an"), { id: 17, zh: "西安", en: "Xi'an", country: "China" });
  assert.deepEqual(resolveCity("Changsha"), { id: 344, zh: "长沙", en: "Changsha", country: "China" });
  assert.deepEqual(resolveCity("Hong Kong"), { id: 341, zh: "香港", en: "Hong Kong", country: "Hong Kong" });
  assert.deepEqual(resolveCity("Hefei"), { id: 110, zh: "合肥", en: "Hefei", country: "China" });
  assert.deepEqual(resolveCity("2"), { id: 2, zh: "北京", en: "Beijing", country: "China" });
  assert.deepEqual(resolveCity("999"), { id: 999, zh: "", en: "City 999", country: "Unknown" });
  assert.deepEqual(resolveCity("Lhasa"), { id: null, zh: "Lhasa", en: "Lhasa", country: "Unknown" });
  assert.deepEqual(resolveCityById(344), { id: 344, zh: "长沙", en: "Changsha", country: "China" });
  assert.equal(resolveCityById(99999), null);
  assert.ok(listCities().length >= 50);
});

test("detectExplicitCityInTitle catches Dianping city tags without false positives on cuisine names", () => {
  assert.equal(detectExplicitCityInTitle("【莱莱小笼】电话_地址 -深圳-大众点评网"), "深圳");
  assert.equal(detectExplicitCityInTitle("【老北京烤鸭】-合肥-第2页-大众点评网"), "合肥");
  assert.equal(detectExplicitCityInTitle("【某汤包】-广州美食-大众点评"), "广州");
  assert.equal(detectExplicitCityInTitle("【四季民福北京烤鸭】营业时间 - 大众点评网"), null);
  assert.equal(detectExplicitCityInTitle("上海小笼包特色店 - 大众点评网"), null);
});

test("buildChineseSearchTerms translates English food, lifestyle, and neighborhoods while preserving brand/Chinese names", () => {
  const q1 = buildChineseSearchTerms({ query: "hotpot in french concession" });
  assert.equal(q1.neighborhoodZh, "法租界");
  assert.equal(q1.termsZh, "火锅");

  const q2 = buildChineseSearchTerms({ query: "specialty coffee", neighborhood: "Sanlitun" });
  assert.equal(q2.termsZh, "精品咖啡 手冲咖啡");
  assert.equal(q2.neighborhoodZh, "三里屯");

  const q3 = buildChineseSearchTerms({ query: "Haidilao hotpot", category: "food" });
  assert.match(q3.termsZh, /火锅/);
  assert.match(q3.termsZh, /Haidilao/);

  const q4 = buildChineseSearchTerms({ query: "卿庭鲜货火锅" });
  assert.equal(q4.termsZh, "卿庭鲜货火锅");

  const q5 = buildChineseSearchTerms({ query: "vintage shopping mall", neighborhood: "Taikoo Li" });
  assert.match(q5.termsZh, /中古/);
  assert.match(q5.termsZh, /商场/);
  assert.equal(q5.neighborhoodZh, "太古里");

  const q6 = buildChineseSearchTerms({ query: "vintage clothing" });
  assert.match(q6.termsZh, /中古/);
  assert.match(q6.termsZh, /买手店/);
});

test("matchDishRankingSkus, isFoodOrDrinkQuery, and isMustEatIntent classify queries accurately", () => {
  assert.equal(matchDishRankingSkus("xiaolongbao", "小笼包")[0].skuId, "10000022");
  assert.equal(matchDishRankingSkus("peking duck", "北京烤鸭")[0].skuId, "10000029");
  assert.equal(matchDishRankingSkus("specialty coffee", "精品咖啡 手冲咖啡")[0].skuId, "10494378");
  assert.equal(matchDishRankingSkus("vintage clothing", "中古 复古服装 买手店").length, 0);

  assert.equal(isFoodOrDrinkQuery("xiaolongbao", "", "小笼包"), true);
  assert.equal(isFoodOrDrinkQuery("vintage clothing", "", "中古 复古服装 买手店"), false);
  assert.equal(isFoodOrDrinkQuery("foot massage", "massage", "足疗 按摩"), false);

  assert.equal(isMustEatIntent("must eat shanghai", "必吃榜"), true);
  assert.equal(isMustEatIntent("vintage clothing", "中古"), false);
});

test("translateStatus and translateSubScores map Dianping strings cleanly", () => {
  assert.equal(translateStatus("营业中"), "Open");
  assert.equal(translateStatus("已关门"), "Permanently Closed");
  assert.equal(translateStatus("休息中"), "Closed (Outside Hours)");
  assert.equal(translateStatus(""), "Unknown");

  assert.deepEqual(translateSubScores(["口味:4.8", "环境:4.7", "服务:4.9"]), {
    raw: ["口味:4.8", "环境:4.7", "服务:4.9"],
    taste: 4.8,
    ambiance: 4.7,
    service: 4.9,
  });
  assert.equal(translateSubScores([]), null);
  assert.equal(translateSubScores(null), null);
});
