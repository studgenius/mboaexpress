import assert from "node:assert/strict";
import { test } from "node:test";
import { abroadAmount, formatAmount, formatMoney, formatShort, localiseMoney, parseMoney, setCurrency, toMajor } from "../../web/src/lib/money";
import { moneyText, useCurrency } from "../../supabase/functions/_shared/money";
import { translate } from "../../web/src/i18n/index";

test("CFA franc: nothing changes", () => {
  assert.equal(formatMoney(2500), "2\u202f500 FCFA");
  assert.equal(parseMoney("2 500"), 2500);
  assert.equal(parseMoney(""), null);
  assert.equal(toMajor(2500), 2500);
  assert.equal(localiseMoney("Minimum 1 000 FCFA"), "Minimum 1 000 FCFA");
  assert.equal(abroadAmount(655957), "≈ 1000.00 €");
  assert.equal(moneyText(2500), "2 500 FCFA");
});

test("Barbados and Grenada: cents", () => {
  setCurrency("BBD");
  assert.equal(formatMoney(350), "Bds$3.50");
  assert.equal(formatMoney(-123456), "-Bds$1,234.56");
  assert.equal(formatAmount(500), "5.00");
  for (const [t, v] of [["3.50", 350], ["3,5", 350], ["12", 1200], [".5", 50], ["", null], [".", null], ["0.29", 29], ["1.999", 199]] as const) assert.equal(parseMoney(t), v, t);
  assert.equal(formatShort(1_250_000), "13k");
  assert.equal(localiseMoney("Minimum withdrawal 1 000 FCFA"), "Minimum withdrawal Bds$10.00");
  assert.equal(localiseMoney("Price (FCFA)"), "Price (Bds$)");
  assert.equal(localiseMoney("2,000–5,000 FCFA"), "Bds$20.00–Bds$50.00");
  assert.equal(translate("Base fare (FCFA)"), "Base fare (Bds$)");
  assert.equal(abroadAmount(1000), "≈ US$5.00");
  setCurrency("XCD");
  assert.equal(formatMoney(2700), "EC$27.00");
  assert.equal(abroadAmount(2700), "≈ US$10.00");
  useCurrency({ code: "XCD", symbol: "EC$", decimals: 2, symbol_first: true });
  assert.equal(moneyText(250), "EC$2.50");
  useCurrency({ code: "X" }); // incomplete: ignored
  assert.equal(moneyText(250), "EC$2.50");
});
