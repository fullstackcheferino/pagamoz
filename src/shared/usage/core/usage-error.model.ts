import { Effect, Result } from "effect";

// A programmer mistake: invalid configuration, a malformed amount, a description
// that is too long or a Reference the provider would reject. It is the only thing
// pagamoz ever throws; everything that can happen to a Charge or Refund comes back
// as an outcome value instead.
export class UsageError extends Error {
  override readonly name = "PagamozUsageError";
}

/** Continues with a valid value, or stops with a UsageError describing the mistake. */
export const getOrDie = <A>(result: Result.Result<A, string>): Effect.Effect<A> =>
  Result.isSuccess(result) ? Effect.succeed(result.success) : Effect.die(new UsageError(result.failure));
