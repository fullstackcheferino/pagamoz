import { Effect, Layer, Result } from "effect";

import { Charges } from "@/payments/charges/core/charges.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import type { Failed } from "@/shared/outcomes/core/outcome.model";
import { getOrDie, PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

const unknownProvider = (provider: unknown) =>
  Effect.die(new PagamozUsageError("unknown_provider", `Unknown provider ${JSON.stringify(provider)}.`));

export const liveCharges: Layer.Layer<Charges, never, Mpesa> = Layer.effect(
  Charges,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Charges.create")(function* (request) {
        if (request.provider !== "mpesa") return yield* unknownProvider(request.provider);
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
        if (request.provider !== "mpesa") return yield* unknownProvider(request.provider);
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkCharge(reference);
      }),
    };
  }),
);
