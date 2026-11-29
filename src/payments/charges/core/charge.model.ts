import { Result } from "effect";

import type { MpesaChargeRequest } from "@/providers/mpesa/core/mpesa.model";
import { describeInput, PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

/** The Providers pagamoz can take money through. */
export type ProviderName = "mpesa";

/**
 * Reads which Provider a Charge or Refund request is for. Requests come from
 * JavaScript callers too, so even the request's shape is unchecked.
 */
export const parseProvider = (request: unknown): Result.Result<ProviderName, PagamozUsageError> => {
  const provider =
    typeof request === "object" && request !== null && "provider" in request ? request.provider : undefined;
  return provider === "mpesa"
    ? Result.succeed(provider)
    : Result.fail(new PagamozUsageError("unknown_provider", `Unknown provider ${describeInput(provider)}.`));
};

interface ChargeRequests {
  readonly mpesa: MpesaChargeRequest;
}

/** A request to create a Charge: the fields every Provider shares, plus its own. */
export type ChargeRequest<P extends ProviderName = ProviderName> = ChargeRequests[P];

/** A request to find out what happened to a Charge, by its Reference. */
export interface ChargeCheckRequest<P extends ProviderName = ProviderName> {
  readonly provider: P;
  readonly reference: string;
}
