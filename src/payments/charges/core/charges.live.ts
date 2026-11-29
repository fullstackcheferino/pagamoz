import { Effect, Layer, Result } from "effect";

import { Charges } from "@/payments/charges/core/charges.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import type { Failed } from "@/shared/outcomes/core/outcome.model";
import { getOrDie, PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

// Requests come from JavaScript callers too, so even their shape is unchecked.
const providerOf = (request: unknown): unknown =>
  typeof request === "object" && request !== null && "provider" in request ? request.provider : undefined;

const unknownProvider = (request: unknown) =>
  Effect.die(
    new PagamozUsageError("unknown_provider", `Unknown provider ${JSON.stringify(providerOf(request))}.`),
  );

export const liveCharges: Layer.Layer<Charges, never, Mpesa> = Layer.effect(
  Charges,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Charges.create")(function* (request) {
        if (providerOf(request) !== "mpesa") return yield* unknownProvider(request);
        // Mistakes stop before anything is sent.
        const charge = yield* getOrDie(MpesaRules.parseCharge(request));
        // A phone number is the Payer's input, so a bad one is an outcome, and it
        // costs no request to the Provider.
        const phone = MpesaRules.parsePhone(request.phone);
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
        return yield* mpesa.charge({ ...charge, phone: phone.success });
      }),
      check: Effect.fn("Charges.check")(function* (request) {
        if (providerOf(request) !== "mpesa") return yield* unknownProvider(request);
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkCharge(reference);
      }),
    };
  }),
);
