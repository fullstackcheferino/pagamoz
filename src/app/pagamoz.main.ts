import { Result } from "effect";

import { makePagamoz, type PagamozClient, type PagamozConfig } from "@/app/pagamoz.layer";
import { liveHttpClient } from "@/shared/http/core/http-client.live";
import * as PhoneNumber from "@/shared/phone/core/phone.model";

// The package entry. Pagamoz, Phone and PagamozUsageError are the only runtime
// exports; everything else is internal. Server only: the configuration holds long-lived secrets.

class PagamozInstance {
  readonly charges: PagamozClient["charges"];

  constructor(config: PagamozConfig) {
    const client = makePagamoz(config, liveHttpClient);
    this.charges = client.charges;
    if (client.refunds !== undefined) Object.defineProperty(this, "refunds", { value: client.refunds });
  }
}

/** The type of a configured pagamoz, such as `Pagamoz<typeof config>`. */
export type Pagamoz<C extends PagamozConfig = PagamozConfig> = PagamozClient<C>;

/**
 * Accepts and refunds payments in Mozambique with one simple API. Create it once
 * with an object per provider:
 *
 * ```ts
 * const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } })
 * ```
 *
 * Throws a `PagamozUsageError` when the configuration is invalid.
 */
// The construct signature is generic so the configuration narrows the interface:
// only configured Providers are accepted, and `refunds` exists only when refund
// credentials are configured. A class can't declare a property conditionally, so
// the class is given this signature instead.
export const Pagamoz = PagamozInstance as unknown as new <C extends PagamozConfig>(config: C) => Pagamoz<C>;

/** Phone number helpers for checkout forms. */
export const Phone = {
  /**
   * Reads a Mozambican mobile number in any common format (`84 123 4567`,
   * `+258…`, `00258…`, `0841234567`) and returns its 9-digit national number,
   * or `undefined` when it can't be valid.
   */
  parse: (input: string): string | undefined => Result.getOrUndefined(PhoneNumber.parse(input)),
};

export {
  PagamozUsageError,
  type PagamozUsageErrorCode,
} from "@/shared/usage/core/pagamoz-usage-error.model";
export type { ChargesClient, PagamozConfig, RefundsClient } from "@/app/pagamoz.layer";
export type { ChargeCheckRequest, ChargeRequest } from "@/payments/charges/core/charge.model";
export type { RefundCheckRequest, RefundRequest } from "@/payments/refunds/core/refund.model";
export type { MpesaConfig } from "@/providers/mpesa/core/mpesa-config.model";
export type { MpesaChargeRequest, MpesaRefundRequest } from "@/providers/mpesa/core/mpesa.model";
export type { ProviderName } from "@/shared/providers/core/provider.model";
export type {
  ChargeChecked,
  ChargeCreated,
  Failed,
  FailureReason,
  NotFound,
  Paid,
  Pending,
  RefundChecked,
  Refunded,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";
export type { Amount, Currency } from "@/shared/money/core/money.model";
