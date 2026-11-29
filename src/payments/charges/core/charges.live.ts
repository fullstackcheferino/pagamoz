import { Effect, Layer, Result } from "effect";

import * as Charge from "@/payments/charges/core/charge.model";
import { Charges } from "@/payments/charges/core/charges.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import type { Failed } from "@/shared/outcomes/core/outcome.model";
import { getOrDie } from "@/shared/usage/core/pagamoz-usage-error.model";

export const liveCharges: Layer.Layer<Charges, never, Mpesa> = Layer.effect(
  Charges,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Charges.create")(function* (request) {
        yield* getOrDie(Charge.parseProvider(request));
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
        yield* getOrDie(Charge.parseProvider(request));
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkCharge(reference);
      }),
    };
  }),
);
