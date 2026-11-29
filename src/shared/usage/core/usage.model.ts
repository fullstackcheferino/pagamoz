import { Effect, Result } from "effect";

import type { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

// Helpers for reporting programmer mistakes.

/**
 * Describes a value a caller passed, for an error message. It never throws, since
 * the value isn't validated yet: JSON.stringify throws on a BigInt or a cycle.
 */
export const describeInput = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  // Not Array.isArray: it throws on a revoked Proxy.
  if (typeof value === "object" && value !== null) return "an object";
  if (typeof value === "function") return "a function";
  return String(value);
};

/** Continues with a valid value, or stops with the PagamozUsageError describing the mistake. */
export const getOrDie = <A>(result: Result.Result<A, PagamozUsageError>): Effect.Effect<A> =>
  Result.isSuccess(result) ? Effect.succeed(result.success) : Effect.die(result.failure);
