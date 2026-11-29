import { Result } from "effect";

import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";
import * as Usage from "@/shared/usage/core/usage.model";

/** The Providers pagamoz can take money through. */
export type ProviderName = "mpesa";

/**
 * Reads which Provider a Charge or Refund request is for. Requests come from
 * JavaScript callers too, so even the request's shape is unchecked.
 */
export const parse = (request: unknown): Result.Result<ProviderName, PagamozUsageError> => {
  const provider =
    typeof request === "object" && request !== null && "provider" in request ? request.provider : undefined;
  return provider === "mpesa"
    ? Result.succeed(provider)
    : Result.fail(
        new PagamozUsageError("unknown_provider", `Unknown provider ${Usage.describeInput(provider)}.`),
      );
};
