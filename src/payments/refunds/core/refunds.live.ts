import { Effect, Layer } from "effect";

import { Refunds } from "@/payments/refunds/core/refunds.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import * as Provider from "@/shared/providers/core/provider.model";
import * as Usage from "@/shared/usage/core/usage.model";

export const liveRefunds: Layer.Layer<Refunds, never, Mpesa> = Layer.effect(
  Refunds,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Refunds.create")(function* (request) {
        yield* Usage.getOrDie(Provider.parse(request));
        const refund = yield* Usage.getOrDie(MpesaRules.parseRefund(request));
        return yield* mpesa.refund(refund);
      }),
      check: Effect.fn("Refunds.check")(function* (request) {
        yield* Usage.getOrDie(Provider.parse(request));
        const reference = yield* Usage.getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkRefund(reference);
      }),
    };
  }),
);
