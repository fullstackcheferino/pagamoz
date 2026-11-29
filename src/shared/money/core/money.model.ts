import { Result } from "effect";

import { describeInput } from "@/shared/usage/core/pagamoz-usage-error.model";

// Amounts are integers of the currency's smallest unit. There is no floating
// point anywhere: text is split into whole and fractional digits and combined
// with integer arithmetic.

/** Decimal places per currency. */
const decimalsByCurrency: { readonly [C in "MZN"]: number } = { MZN: 2 };

export type Currency = keyof typeof decimalsByCurrency;

/** An amount as people read it, such as `{ value: "500.00", currency: "MZN" }`. */
export interface Amount<C extends Currency = Currency> {
  readonly value: string;
  readonly currency: C;
}

export interface Money {
  /** The amount in the currency's smallest unit, such as centavos. */
  readonly minor: number;
  readonly currency: Currency;
}

const amountPattern = /^(\d+)(?:\.(\d+))?$/;

const isCurrency = (currency: string): currency is Currency => Object.hasOwn(decimalsByCurrency, currency);

/** Reads the text form of an amount. Fails with a description of what is wrong. */
export const parse = (amount: Amount): Result.Result<Money, string> => {
  // Callers in plain JavaScript can leave the amount out entirely.
  if (typeof amount !== "object" || amount === null) {
    return Result.fail(`Missing amount. Write it like { value: "500.00", currency: "MZN" }.`);
  }
  const { value, currency } = amount;
  if (typeof currency !== "string" || !isCurrency(currency)) {
    return Result.fail(`Unsupported currency ${describeInput(currency)}.`);
  }
  const match = typeof value === "string" ? amountPattern.exec(value) : null;
  if (match === null) {
    return Result.fail(
      `Malformed amount ${describeInput(value)}. Write it like "500" or "500.00", with no sign, spaces, commas or thousands separators.`,
    );
  }
  const decimals = decimalsByCurrency[currency];
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) {
    return Result.fail(
      `Amount ${JSON.stringify(value)} has more than ${decimals} decimal places for ${currency}.`,
    );
  }
  const minor = Number(whole + fraction.padEnd(decimals, "0"));
  if (!Number.isSafeInteger(minor)) {
    return Result.fail(`Amount ${JSON.stringify(value)} is too large.`);
  }
  if (minor === 0) {
    return Result.fail(`Amount ${JSON.stringify(value)} must be greater than zero.`);
  }
  return Result.succeed({ minor, currency });
};

/** Writes money back in its text form, always with the currency's decimals: `"500.00"`. */
export const format = (money: Money): Amount => {
  const decimals = decimalsByCurrency[money.currency];
  const digits = String(money.minor).padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals);
  return { value: decimals === 0 ? whole : `${whole}.${fraction}`, currency: money.currency };
};

/** Whether the money is a whole number of the currency's main unit. */
export const isWhole = (money: Money): boolean =>
  money.minor % 10 ** decimalsByCurrency[money.currency] === 0;
