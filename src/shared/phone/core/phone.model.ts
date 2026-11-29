import { type Brand, Result } from "effect";

import { describeInput } from "@/shared/usage/core/pagamoz-usage-error.model";

/** A Mozambican mobile number as its 9-digit national number, such as `841234567`. */
export type Phone = string & Brand.Brand<"Phone">;

// Separators people type between digit groups.
const separators = /[\s\-.()]/g;

// The country code may be written +258, 00258 or 258, or replaced by a trunk 0.
const prefixed = /^(?:\+258|00258|258|0)?(\d{9})$/;

// Mobile numbers are 8 followed by an operator digit from 2 to 7 and 7 more digits.
const mobile = /^8[2-7]\d{7}$/;

/** Reads a phone number in any common format into its 9-digit national number. */
export const parse = (input: string): Result.Result<Phone, string> => {
  const national = typeof input === "string" ? prefixed.exec(input.replace(separators, ""))?.[1] : undefined;
  if (national === undefined || !mobile.test(national)) {
    return Result.fail(`${describeInput(input)} is not a Mozambican mobile number.`);
  }
  // The only place a Phone is made, so the only place it is branded.
  return Result.succeed(national as Phone);
};
