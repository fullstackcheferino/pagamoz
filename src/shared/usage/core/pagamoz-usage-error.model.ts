import { Effect, Result } from "effect";

// A programmer mistake: invalid configuration, a malformed amount, a description
// that is too long or a Reference the provider would reject. It is the only thing
// pagamoz ever throws; everything that can happen to a Charge or Refund comes back
// as a result value instead.

/** Which mistake was made, so callers can branch without reading the message. */
export type PagamozUsageErrorCode =
  /** The configuration passed to `new Pagamoz(...)` is invalid. */
  | "invalid_config"
  /** The request names a provider that isn't configured. */
  | "unknown_provider"
  /** The amount is malformed, zero, negative, too precise or in a currency the provider doesn't take. */
  | "invalid_amount"
  /** The reference has characters or a length the provider rejects. */
  | "invalid_reference"
  /** The description is empty or too long for the provider. */
  | "invalid_description"
  /** A refund's transaction ID is missing. */
  | "invalid_transaction_id"
  /** A refund was asked for, but no refund credentials are configured. */
  | "refunds_not_configured";

export class PagamozUsageError extends Error {
  override readonly name = "PagamozUsageError";
  readonly code: PagamozUsageErrorCode;

  constructor(code: PagamozUsageErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Describes a value a caller passed, for an error message. It never throws, since
 * the value isn't validated yet: JSON.stringify throws on a BigInt or a cycle.
 */
export const describeInput = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "object" && value !== null) return Array.isArray(value) ? "an array" : "an object";
  if (typeof value === "function") return "a function";
  return String(value);
};

/** Continues with a valid value, or stops with the PagamozUsageError describing the mistake. */
export const getOrDie = <A>(result: Result.Result<A, PagamozUsageError>): Effect.Effect<A> =>
  Result.isSuccess(result) ? Effect.succeed(result.success) : Effect.die(result.failure);
