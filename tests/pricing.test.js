const test = require("node:test");
const assert = require("node:assert/strict");
const { calculate } = require("../pricing.js");

const base = {
  mode: "local", cases: 3000, steps: 1, retry: 8,
  inputTokens: 1200, outputTokens: 250, inputRate: 1.08,
  outputRate: 4.32, days: 20, dayCost: 1800,
  infra: 800, support: 2000, unitCost: 0.30,
  buffer: 15, markup: 30, minutes: 8, hourly: 70,
  conversion: 40
};

test("local model has token volume without an API token charge", () => {
  const result = calculate(base);
  assert.equal(result.inputVolume, 3888000);
  assert.equal(result.outputVolume, 810000);
  assert.equal(result.modelMonthly, 0);
  assert.equal(result.implementation, 46800);
  assert.equal(result.annualService, 59826);
  assert.equal(result.firstYear, 106626);
  assert.equal(result.annualBenefit, 134400);
  assert.ok(result.payback > 0 && result.payback < 8);
});

test("external API prices input and output separately and scales case volume", () => {
  const api = calculate({ ...base, mode: "api" });
  assert.ok(Math.abs(api.modelMonthly - 7.69824) < 0.00001);
  assert.ok(api.annualService > calculate(base).annualService);
  const peak = calculate({ ...base, mode: "api" }, 1.6);
  assert.equal(peak.cases, 4800);
  assert.ok(Math.abs(peak.inputVolume - api.inputVolume * 1.6) < 0.001);
  assert.ok(peak.firstYear > api.firstYear);
});

test("zero or insufficient benefit does not claim payback", () => {
  const result = calculate({ ...base, minutes: 0 });
  assert.equal(result.roi, -100);
  assert.equal(result.payback, null);
});
