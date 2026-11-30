import { Effect, Result } from "effect";

import * as Money from "@/shared/money/core/money.model";
import type {
  ChargeChecked,
  ChargeCreated,
  Failed,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";
import * as Phone from "@/shared/phone/core/phone.model";
import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";
import * as Usage from "@/shared/usage/core/usage.model";

// M-Pesa's own rules for what a Charge or Refund may contain. Both the live
// provider and the fake go through fromSender, so they reject the same mistakes.

/** The currencies M-Pesa accepts. */
type MpesaCurrency = "MZN";

const currencies: ReadonlyArray<Money.Currency> = ["MZN"];

export interface MpesaChargeRequest {
  readonly provider: "mpesa";
  readonly amount: Money.Amount<MpesaCurrency>;
  /** Your own identifier for this Charge: 1–20 letters, digits or underscores. */
  readonly reference: string;
  /** The Payer's phone number, in any common format. */
  readonly phone: string;
  /** Shown on the Payer's phone, up to 20 characters. Defaults to the Reference. */
  readonly description?: string;
}

export interface MpesaRefundRequest {
  readonly provider: "mpesa";
  /** Your own identifier for this Refund, distinct from the Charge's. */
  readonly reference: string;
  /** The Provider transaction ID of the paid Charge. */
  readonly transactionId: string;
  /** How much to return. Defaults to the whole Charge. */
  readonly amount?: Money.Amount<MpesaCurrency>;
}

/** A Charge that M-Pesa will accept the shape of. */
export interface MpesaCharge {
  readonly reference: string;
  readonly money: Money.Money;
  readonly description: string;
  readonly phone: Phone.Phone;
}

export interface MpesaRefund {
  readonly reference: string;
  readonly transactionId: string;
  /** Undefined for a full Refund. */
  readonly money: Money.Money | undefined;
}

// Every M-Pesa SDK keeps third-party references within ^\w+$ and 20 characters,
// and input_TransactionReference is documented as 1 to 20 characters (INS-17).
const referencePattern = /^\w{1,20}$/;
const descriptionMaxLength = 20;

/** Checks a Reference against M-Pesa's rules. */
export const parseReference = (reference: string): Result.Result<string, PagamozUsageError> =>
  typeof reference === "string" && referencePattern.test(reference)
    ? Result.succeed(reference)
    : Result.fail(
        new PagamozUsageError(
          "invalid_reference",
          `Reference ${Usage.describeInput(reference)} must be 1–20 letters, digits or underscores for M-Pesa.`,
        ),
      );

const parseDescription = (description: string): Result.Result<string, PagamozUsageError> =>
  typeof description === "string" && description.length >= 1 && description.length <= descriptionMaxLength
    ? Result.succeed(description)
    : Result.fail(
        new PagamozUsageError(
          "invalid_description",
          `Description ${Usage.describeInput(description)} must be 1–${descriptionMaxLength} characters for M-Pesa.`,
        ),
      );

const parseMoney = (amount: Money.Amount): Result.Result<Money.Money, PagamozUsageError> =>
  Result.mapError(
    Result.flatMap(Money.parse(amount), (money) =>
      currencies.includes(money.currency)
        ? Result.succeed(money)
        : Result.fail(`M-Pesa does not accept ${money.currency}.`),
    ),
    (message) => new PagamozUsageError("invalid_amount", message),
  );

/**
 * Checks everything about a Charge except the phone number. A phone number is the
 * Payer's input rather than a programmer mistake, so it is checked separately.
 */
export const parseCharge = (
  request: MpesaChargeRequest,
): Result.Result<Omit<MpesaCharge, "phone">, PagamozUsageError> =>
  Result.gen(function* () {
    const reference = yield* parseReference(request.reference);
    const money = yield* parseMoney(request.amount);
    const description = yield* parseDescription(request.description ?? reference);
    return { reference, money, description };
  });

export const parseRefund = (request: MpesaRefundRequest): Result.Result<MpesaRefund, PagamozUsageError> =>
  Result.gen(function* () {
    const reference = yield* parseReference(request.reference);
    if (typeof request.transactionId !== "string" || request.transactionId.length === 0) {
      return yield* Result.fail(
        new PagamozUsageError(
          "invalid_transaction_id",
          "transactionId must be the Provider transaction ID of a paid Charge.",
        ),
      );
    }
    const money = request.amount === undefined ? undefined : yield* parseMoney(request.amount);
    return { reference, transactionId: request.transactionId, money };
  });

/** M-Pesa takes only Vodacom numbers, which start 84 or 85. */
export const parsePhone = (input: string): Result.Result<Phone.Phone, string> =>
  Result.flatMap(Phone.parse(input), (phone) =>
    /^8[45]/.test(phone) ? Result.succeed(phone) : Result.fail(`${phone} is not an M-Pesa number.`),
  );

/** The MSISDN format M-Pesa expects: 258 followed by the 9-digit number. */
export const formatMsisdn = (phone: Phone.Phone): string => `258${phone}`;

/**
 * Amounts as M-Pesa expects them: whole amounts without decimals ("500"), and
 * others with two ("500.50"). The sandbox has only been seen to accept whole amounts.
 */
export const formatAmount = (money: Money.Money): string => {
  const { value } = Money.format(money);
  return Money.isWhole(money) ? (value.split(".")[0] ?? value) : value;
};

/** What a version of M-Pesa does with a Charge or Refund that has passed M-Pesa's rules. */
export interface MpesaSender {
  readonly charge: (charge: MpesaCharge) => Effect.Effect<ChargeCreated>;
  readonly checkCharge: (reference: string) => Effect.Effect<ChargeChecked>;
  readonly refund: (refund: MpesaRefund) => Effect.Effect<RefundCreated>;
  readonly checkRefund: (reference: string) => Effect.Effect<RefundChecked>;
}

/**
 * Puts M-Pesa's rules in front of a sender. A programmer mistake is a defect; a
 * phone number that isn't M-Pesa's is the Payer's input, so it comes back as a
 * failed Charge without reaching the sender.
 */
export const fromSender = (sender: MpesaSender) => ({
  charge: Effect.fn("Mpesa.charge")(function* (request: MpesaChargeRequest) {
    const charge = yield* Usage.getOrDie(parseCharge(request));
    const phone = parsePhone(request.phone);
    if (Result.isFailure(phone)) {
      const invalidPhone: Failed = {
        status: "failed",
        reason: "invalid_phone",
        reference: charge.reference,
        providerCode: undefined,
        providerMessage: undefined,
      };
      return invalidPhone;
    }
    return yield* sender.charge({ ...charge, phone: phone.success });
  }),
  checkCharge: Effect.fn("Mpesa.checkCharge")(function* (reference: string) {
    return yield* sender.checkCharge(yield* Usage.getOrDie(parseReference(reference)));
  }),
  refund: Effect.fn("Mpesa.refund")(function* (request: MpesaRefundRequest) {
    return yield* sender.refund(yield* Usage.getOrDie(parseRefund(request)));
  }),
  checkRefund: Effect.fn("Mpesa.checkRefund")(function* (reference: string) {
    return yield* sender.checkRefund(yield* Usage.getOrDie(parseReference(reference)));
  }),
});
