// The provider-neutral vocabulary for what happened to a Charge or Refund.
// No provider's codes appear here; each provider translates its own answers into
// these values.

/** Why a Charge or Refund didn't happen, phrased as what the caller should do next. */
export type FailureReason =
  /** The Payer doesn't have enough money. Ask them to top up. */
  | "insufficient_funds"
  /** The Payer declined, entered a wrong PIN or didn't answer in time. Offer to try again. */
  | "cancelled_by_payer"
  /** The phone number can't be valid, or isn't on that Provider. Ask the Payer to re-enter it. */
  | "invalid_phone"
  /** The Provider already has this Reference. If you sent it before, check it. */
  | "duplicate_reference"
  /** A wallet limit blocks the payment. Explain it to the Payer. */
  | "limit_exceeded"
  /** The Provider is down and nothing was charged. Ask the Payer to try later. */
  | "provider_unavailable"
  /** Anything else the Provider refused. See the provider code. */
  | "rejected";

/** What every outcome carries, so callers can log the Provider's own answer. */
interface Answer {
  /** The caller's own identifier for the Charge or Refund. */
  readonly reference: string;
  /** The Provider's original code, when it gave one. */
  readonly providerCode: string | undefined;
  /** The Provider's original message, when it gave one. */
  readonly providerMessage: string | undefined;
}

export interface Paid<TransactionId extends string | undefined = string> extends Answer {
  readonly status: "paid";
  /** The Provider transaction ID. Store it: a Refund needs it. */
  readonly transactionId: TransactionId;
}

export interface Refunded extends Answer {
  readonly status: "refunded";
  /** The Provider's identifier for the Refund itself, when it returns one. */
  readonly transactionId: string | undefined;
}

export interface Failed extends Answer {
  readonly status: "failed";
  readonly reason: FailureReason;
}

/** The outcome isn't known yet. Settle it later by checking with the same Reference. */
export interface Pending extends Answer {
  readonly status: "pending";
}

/** The Provider never received this Reference, so it is safe to send it again. */
export interface NotFound extends Answer {
  readonly status: "not_found";
}

export type ChargeCreated = Paid | Failed | Pending;

/**
 * A Charge found by a check is `paid`, but the Provider may not say which
 * transaction it was, so `transactionId` can be missing.
 */
export type ChargeChecked = Paid<string | undefined> | Failed | Pending | NotFound;

export type RefundCreated = Refunded | Failed | Pending;

export type RefundChecked = Refunded | Failed | Pending | NotFound;
