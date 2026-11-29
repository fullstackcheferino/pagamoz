import { Result } from "effect";
import { describe, expect, it } from "vitest";

import * as Phone from "@/shared/phone/core/phone.model";

describe("Phone.parse", () => {
  it.each([
    "841234567",
    "84 123 4567",
    "84-123-4567",
    "84.123.4567",
    "0841234567",
    "+258841234567",
    "+258 84 123 4567",
    "00258841234567",
    "258841234567",
    "(+258) 84 123 4567",
  ])("reads %s as 841234567", (input) => {
    expect(Phone.parse(input)).toEqual(Result.succeed("841234567"));
  });

  it.each([
    ["Tmcel", "821234567"],
    ["Movitel", "871234567"],
  ])("accepts %s numbers", (_, input) => {
    expect(Result.isSuccess(Phone.parse(input))).toBe(true);
  });

  it.each([
    ["too short", "84123456"],
    ["too long", "8412345678"],
    ["a landline", "211234567"],
    ["an unused mobile prefix", "891234567"],
    ["another country's code", "+27841234567"],
    ["letters", "84 123 abcd"],
    ["empty", ""],
  ])("rejects a number that is %s", (_, input) => {
    expect(Result.isFailure(Phone.parse(input))).toBe(true);
  });
});
