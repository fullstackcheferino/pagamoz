import { randomBytes } from "node:crypto";

import { Effect, Layer } from "effect";

import { findScenario, type MpesaScenario } from "@/providers/mpesa/core/mpesa-scenario.model";
import type { MpesaFakeSettings } from "@/providers/mpesa/core/mpesa-config.model";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import type {
  ChargeChecked,
  ChargeCreated,
  FailureReason,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";
import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";
import * as Usage from "@/shared/usage/core/usage.model";

// An in-memory M-Pesa for the "fake" environment: no network, no credentials.
// The Payer's phone number chooses the outcome (see mpesa-scenario.model.ts), and
// References are remembered for the lifetime of the instance, as M-Pesa remembers them.

/** What M-Pesa would hold for a Reference. */
type Held =
  | {
      readonly kind: "charge";
      readonly scenario: MpesaScenario;
      readonly settled: "paid" | "pending" | FailureReason;
      readonly transactionId: string | undefined;
      readonly minor: number;
      refundedMinor: number;
    }
  | { readonly kind: "refund" };

interface ProviderSays {
  readonly providerCode: string | undefined;
  readonly providerMessage: string | undefined;
}

// The fake answers with M-Pesa's own codes where M-Pesa has one, so logs look alike.
const says = (providerCode?: string, providerMessage?: string): ProviderSays => ({
  providerCode,
  providerMessage,
});

const processed = says("INS-0", "Request processed successfully");
const duplicate = says("INS-10", "Duplicate Transaction");
const missingReference = says("INS-20", "Missing Reference");
const noAnswer = says();

const failures: Partial<
  Record<MpesaScenario, { reason: FailureReason; answer: ProviderSays; held: boolean }>
> = {
  insufficient_funds: {
    reason: "insufficient_funds",
    answer: says("INS-2006", "Insufficient balance"),
    held: true,
  },
  cancelled_by_payer: {
    reason: "cancelled_by_payer",
    answer: says("INS-5", "Transaction cancelled by customer"),
    held: true,
  },
  limit_exceeded: { reason: "limit_exceeded", answer: says(undefined, "Wallet limit exceeded"), held: true },
  // Nothing reached M-Pesa, so it holds nothing and a later check is not_found.
  provider_unreachable: { reason: "provider_unavailable", answer: noAnswer, held: false },
  provider_overloaded: {
    reason: "provider_unavailable",
    answer: says("INS-16", "Unable to handle the request due to a temporary overloading"),
    held: false,
  },
  rejected: { reason: "rejected", answer: says("INS-6", "Transaction Failed"), held: true },
  invalid_phone: { reason: "invalid_phone", answer: says("INS-2051", "MSISDN invalid"), held: true },
};

// The Payer confirms after pagamoz stopped waiting, so M-Pesa holds a paid Charge.
const pendingButPaid: Partial<Record<MpesaScenario, ProviderSays>> = {
  payer_timeout: noAnswer,
  connection_dropped: noAnswer,
  provider_error: says("INS-1", "Internal Error"),
};

const makeTransactionId = (): string => randomBytes(5).toString("hex").toUpperCase();

export const fakeMpesa = (settings: MpesaFakeSettings): Layer.Layer<Mpesa> =>
  Layer.sync(Mpesa, () => {
    const held = new Map<string, Held>();
    const chargesByTransactionId = new Map<string, string>();

    const holdCharge = (
      reference: string,
      scenario: MpesaScenario,
      settled: "paid" | "pending" | FailureReason,
      minor: number,
    ): string | undefined => {
      const transactionId = settled === "paid" ? makeTransactionId() : undefined;
      held.set(reference, { kind: "charge", scenario, settled, transactionId, minor, refundedMinor: 0 });
      if (transactionId !== undefined) chargesByTransactionId.set(transactionId, reference);
      return transactionId;
    };

    return {
      charge: Effect.fn("Mpesa.charge")(function* (request) {
        const parsed = yield* Usage.getOrDie(MpesaRules.parseCharge(request));
        // A phone number that isn't M-Pesa's: there is nothing to send.
        if (parsed._tag === "InvalidPhone") return parsed.failed;
        const { charge } = parsed;
        return yield* Effect.sync((): ChargeCreated => {
          const { reference } = charge;
          if (held.has(reference))
            return { status: "failed", reason: "duplicate_reference", reference, ...duplicate };
          const scenario = findScenario(charge.phone);
          const failure = failures[scenario];
          if (failure !== undefined) {
            if (failure.held) holdCharge(reference, scenario, failure.reason, charge.money.minor);
            return { status: "failed", reason: failure.reason, reference, ...failure.answer };
          }
          const pending = pendingButPaid[scenario];
          if (pending !== undefined) {
            holdCharge(reference, scenario, "paid", charge.money.minor);
            return { status: "pending", reference, ...pending };
          }
          if (scenario === "unknown_status") {
            holdCharge(reference, scenario, "pending", charge.money.minor);
            return {
              status: "pending",
              reference,
              ...says("INS-23", "Unknown Status. Contact M-Pesa Support"),
            };
          }
          const transactionId =
            holdCharge(reference, scenario, "paid", charge.money.minor) ?? makeTransactionId();
          return { status: "paid", transactionId, reference, ...processed };
        });
      }),

      checkCharge: Effect.fn("Mpesa.checkCharge")(function* (input) {
        const reference = yield* Usage.getOrDie(MpesaRules.parseReference(input));
        return yield* Effect.sync((): ChargeChecked => {
          const record = held.get(reference);
          if (record?.kind !== "charge") return { status: "not_found", reference, ...missingReference };
          if (record.scenario === "check_drops_always") return { status: "pending", reference, ...noAnswer };
          // M-Pesa's status query isn't known to return the transaction ID, so the fake doesn't either.
          if (record.settled === "paid")
            return { status: "paid", transactionId: undefined, reference, ...processed };
          if (record.settled === "pending") return { status: "pending", reference, ...processed };
          return { status: "failed", reason: record.settled, reference, ...processed };
        });
      }),

      refund: Effect.fn("Mpesa.refund")(function* (request) {
        const refund = yield* Usage.getOrDie(MpesaRules.parseRefund(request));
        if (settings.refunds === undefined) {
          return yield* Effect.die(
            new PagamozUsageError(
              "refunds_not_configured",
              "Refunds need mpesa.refunds credentials in the configuration.",
            ),
          );
        }
        return yield* Effect.sync((): RefundCreated => {
          const { reference } = refund;
          if (held.has(reference)) {
            return { status: "failed", reason: "duplicate_reference", reference, ...duplicate };
          }
          const chargeReference = chargesByTransactionId.get(refund.transactionId);
          const charge = chargeReference === undefined ? undefined : held.get(chargeReference);
          if (charge?.kind !== "charge" || charge.settled !== "paid") {
            return {
              status: "failed",
              reason: "rejected",
              reference,
              ...says("INS-18", "Invalid TransactionID Used"),
            };
          }
          const remaining = charge.minor - charge.refundedMinor;
          const minor = refund.money?.minor ?? remaining;
          if (minor <= 0 || minor > remaining) {
            return {
              status: "failed",
              reason: "rejected",
              reference,
              ...says("INS-15", "Invalid Amount Used"),
            };
          }
          charge.refundedMinor += minor;
          held.set(reference, { kind: "refund" });
          if (charge.scenario === "refund_drops") return { status: "pending", reference, ...noAnswer };
          return { status: "refunded", transactionId: makeTransactionId(), reference, ...processed };
        });
      }),

      checkRefund: Effect.fn("Mpesa.checkRefund")(function* (input) {
        const reference = yield* Usage.getOrDie(MpesaRules.parseReference(input));
        return yield* Effect.sync(
          (): RefundChecked =>
            held.get(reference)?.kind === "refund"
              ? { status: "refunded", transactionId: undefined, reference, ...processed }
              : { status: "not_found", reference, ...missingReference },
        );
      }),
    };
  });
