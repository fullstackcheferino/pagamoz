import { Result } from "effect";
import { describe, expect, it } from "vitest";

import * as Money from "@/shared/money/core/money.model";

describe("Money.parse", () => {
  it.each([
    ["500.00", 50000],
    ["500", 50000],
    ["500.5", 50050],
    ["0.5", 50],
    ["0.01", 1],
    ["007", 700],
  ])("reads %s MZN as %i centavos", (value, minor) => {
    expect(Money.parse({ value, currency: "MZN" })).toEqual(Result.succeed({ minor, currency: "MZN" }));
  });

  it.each([
    ["with a comma", "500,00"],
    ["zero", "0"],
    ["zero with decimals", "0.00"],
    ["negative", "-5"],
    ["with a plus sign", "+5"],
    ["more precise than centavos", "1.234"],
    ["not a number", "abc"],
    ["empty", ""],
    ["with spaces", " 500"],
    ["with a thousands separator", "1,500.00"],
    ["in exponent form", "5e2"],
    ["a trailing point", "500."],
  ])("rejects an amount %s", (_, value) => {
    expect(Result.isFailure(Money.parse({ value, currency: "MZN" }))).toBe(true);
  });

  it("rejects a currency it doesn't know", () => {
    expect(Result.isFailure(Money.parse({ value: "5", currency: "USD" as Money.Currency }))).toBe(true);
  });
});

describe("Money.format", () => {
  it.each([
    [50000, "500.00"],
    [50050, "500.50"],
    [1, "0.01"],
  ])("writes %i centavos as %s", (minor, value) => {
    expect(Money.format({ minor, currency: "MZN" })).toEqual({ value, currency: "MZN" });
  });
});
