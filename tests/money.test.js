const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  parseAmountToMinor, formatMinor, minorToMajorNumber, toSafeMinor, legacyRealToMinor, MAX_AMOUNT_MINOR, MoneyError,
} = require("../src/utils/money");
const { isValidCalendarDate, isLeapYear, daysInMonth } = require("../src/utils/dates");
const { loadConfig } = require("../src/config/env");

describe("money parsing (exact, never rounded)", () => {
  for (const [input, expected] of [
    [10, 1000], [10.5, 1050], [0.01, 1], [0.1, 10], [19.99, 1999], ["19.99", 1999], ["  7.5 ", 750],
    ["0.07", 7], [999999999.99, MAX_AMOUNT_MINOR], ["100", 10000], [1234567.89, 123456789],
  ]) {
    it(`parses ${JSON.stringify(input)} as ${expected}`, () => assert.equal(parseAmountToMinor(input), expected));
  }

  for (const input of [
    0.1 + 0.2, 1.005, "1.005", 0, "0.00", -5, "-5", 1e21, "1e3", 1e-7, NaN, Infinity, "1,000", "01.5", "", ".5",
    1_000_000_000, "1000000000.00", true, null, {}, [],
  ]) {
    it(`rejects ${typeof input === "number" ? String(input) : JSON.stringify(input)}`, () => {
      assert.throws(() => parseAmountToMinor(input), MoneyError);
    });
  }

  it("explains that values are not rounded", () => {
    assert.throws(() => parseAmountToMinor(1.005), /never rounded/);
  });
});

describe("money formatting and aggregation safety", () => {
  it("formats minor units exactly", () => {
    assert.equal(formatMinor(123450), "1234.50");
    assert.equal(formatMinor(7), "0.07");
    assert.equal(formatMinor(-5n), "-0.05");
    assert.equal(formatMinor(900719925474099100n), "9007199254740991.00");
  });

  it("converts to major-unit numbers that print as the exact decimal", () => {
    assert.equal(minorToMajorNumber(30), 0.3);
    assert.equal(String(minorToMajorNumber(MAX_AMOUNT_MINOR)), "999999999.99");
    assert.equal(minorToMajorNumber(-1050), -10.5);
  });

  it("refuses aggregates beyond the exactly representable range instead of rounding", () => {
    assert.throws(() => toSafeMinor(BigInt(Number.MAX_SAFE_INTEGER) + 1n), MoneyError);
    assert.throws(() => minorToMajorNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n), MoneyError);
    assert.equal(toSafeMinor(42n), 42);
    assert.equal(toSafeMinor(null), 0);
  });
});

describe("legacy REAL conversion", () => {
  for (const [value, expected] of [[5000, 500000], [0.1, 10], [19.99, 1999], [1234567.89, 123456789], [0.3, 30]]) {
    it(`converts ${value} exactly`, () => assert.equal(legacyRealToMinor(value), expected));
  }
  for (const value of [10.005, 0.1 + 0.2, 1e-9, 0, -1, NaN, Infinity, 1e12, "5"]) {
    it(`flags ${String(value)} as ambiguous`, () => assert.equal(legacyRealToMinor(value), null));
  }
});

describe("calendar dates", () => {
  it("knows the Gregorian leap-year rules", () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(isLeapYear(2023), false);
    assert.equal(isLeapYear(1900), false);
    assert.equal(isLeapYear(2000), true);
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(daysInMonth(2023, 2), 28);
  });

  for (const d of ["2024-02-29", "2000-02-29", "1900-01-01", "2100-12-31", "2024-12-31"]) {
    it(`accepts ${d}`, () => assert.equal(isValidCalendarDate(d), true));
  }
  for (const d of ["2023-02-29", "1900-02-29", "2024-04-31", "2024-13-01", "2024-00-10", "2024-01-00", "1899-12-31", "2101-01-01", "2024-1-5", "2024-01-05T00:00", 20240105, null]) {
    it(`rejects ${JSON.stringify(d)}`, () => assert.equal(isValidCalendarDate(d), false));
  }
});

describe("ledger currency configuration", () => {
  it("accepts two-decimal currencies and rejects others", () => {
    assert.equal(loadConfig({ LEDGER_CURRENCY: "EUR" }).currency, "EUR");
    assert.throws(() => loadConfig({ LEDGER_CURRENCY: "JPY" }), /two decimal places/);
    assert.throws(() => loadConfig({ LEDGER_CURRENCY: "KWD" }), /two decimal places/);
  });
});
