import test from "node:test";
import assert from "node:assert/strict";
import { buildChineseSearchTerms, listCities, resolveCity, translateStatus, translateSubScores } from "../lib/cities.js";

test("resolveCity resolves English, Chinese, aliases, numeric IDs, defaults, and unknown cities", () => {
  assert.deepEqual(resolveCity(undefined), { id: 1, zh: "上海", en: "Shanghai", country: "China" });
  assert.deepEqual(resolveCity("chengdu"), { id: 8, zh: "成都", en: "Chengdu", country: "China" });
  assert.deepEqual(resolveCity("广州市"), { id: 4, zh: "广州", en: "Guangzhou", country: "China" });
  assert.deepEqual(resolveCity("Xi'an"), { id: 17, zh: "西安", en: "Xi'an", country: "China" });
  assert.deepEqual(resolveCity("2"), { id: 2, zh: "北京", en: "Beijing", country: "China" });
  assert.deepEqual(resolveCity("999"), { id: 999, zh: "", en: "City 999", country: "Unknown" });
  assert.deepEqual(resolveCity("Lhasa"), { id: null, zh: "Lhasa", en: "Lhasa", country: "Unknown" });
  assert.ok(listCities().length >= 40);
});

test("buildChineseSearchTerms translates English food, lifestyle, and neighborhoods while preserving brand/Chinese names", () => {
  const q1 = buildChineseSearchTerms({ query: "hotpot in french concession" });
  assert.equal(q1.neighborhoodZh, "法租界");
  assert.equal(q1.termsZh, "火锅");

  const q2 = buildChineseSearchTerms({ query: "specialty coffee", neighborhood: "Sanlitun" });
  assert.equal(q2.termsZh, "精品咖啡");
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
