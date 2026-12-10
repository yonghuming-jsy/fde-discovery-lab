"use strict";

const CalderPricing = (() => {
  const bounds = {
    cases: [0, 10000000], steps: [1, 100], retry: [0, 100],
    inputTokens: [0, 10000000], outputTokens: [0, 10000000],
    inputRate: [0, 1000000], outputRate: [0, 1000000],
    days: [0, 100000], dayCost: [0, 1000000],
    infra: [0, 100000000], support: [0, 100000000],
    unitCost: [0, 100000], buffer: [0, 100], markup: [0, 500],
    minutes: [0, 1440], hourly: [0, 100000], conversion: [0, 100]
  };

  function normalize(raw) {
    const result = { mode: raw.mode === "api" ? "api" : "local" };
    for (const [key, [min, max]] of Object.entries(bounds)) {
      const value = Number(raw[key]);
      result[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
    }
    return result;
  }

  function calculate(raw, multiplier = 1) {
    const input = normalize(raw);
    const cases = Math.round(input.cases * Math.max(0, multiplier));
    const calls = cases * input.steps * (1 + input.retry / 100);
    const inputVolume = calls * input.inputTokens;
    const outputVolume = calls * input.outputTokens;
    const modelMonthly = input.mode === "api"
      ? (inputVolume * input.inputRate + outputVolume * input.outputRate) / 1000000
      : 0;
    const modelPerCase = input.mode === "api"
      ? input.steps * (1 + input.retry / 100) *
        (input.inputTokens * input.inputRate + input.outputTokens * input.outputRate) / 1000000
      : 0;
    const variableMonthly = modelMonthly + cases * input.unitCost;
    const implementation = input.days * input.dayCost * (1 + input.markup / 100);
    const annualService = 12 *
      (input.infra + input.support + variableMonthly * (1 + input.buffer / 100)) *
      (1 + input.markup / 100);
    const firstYear = implementation + annualService;
    const annualBenefit = 12 * cases * input.minutes / 60 * input.hourly * input.conversion / 100;
    const roi = firstYear > 0 ? (annualBenefit - firstYear) / firstYear * 100 : null;
    const monthlyNet = (annualBenefit - annualService) / 12;
    const payback = monthlyNet > 0 ? implementation / monthlyNet : null;
    const overage = (modelPerCase + input.unitCost) * (1 + input.buffer / 100) * (1 + input.markup / 100);
    return {
      cases, calls, inputVolume, outputVolume, modelMonthly, implementation,
      annualService, firstYear, renewal: annualService, overage,
      annualBenefit, roi, payback
    };
  }

  return Object.freeze({ normalize, calculate });
})();

if (typeof module !== "undefined" && module.exports) module.exports = CalderPricing;
