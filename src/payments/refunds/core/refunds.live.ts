import { Effect, Layer } from "effect";

import * as Charge from "@/payments/charges/core/charge.model";
import { Refunds } from "@/payments/refunds/core/refunds.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import { getOrDie } from "@/shared/usage/core/pagamoz-usage-error.model";

export const liveRefunds: Layer.Layer<Refunds, never, Mpesa> = Layer.effect(
  Refunds,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Refunds.create")(function* (request) {
        yield* getOrDie(Charge.parseProvider(request));
        const refund = yield* getOrDie(MpesaRules.parseRefund(request));
        return yield* mpesa.refund(refund);
      }),
      check: Effect.fn("Refunds.check")(function* (request) {
        yield* getOrDie(Charge.parseProvider(request));
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkRefund(reference);
      }),
    };
  }),
);
