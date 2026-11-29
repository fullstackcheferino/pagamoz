import { Effect, Layer } from "effect";

import { Refunds } from "@/payments/refunds/core/refunds.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import { getOrDie, PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

const unknownProvider = (provider: unknown) =>
  Effect.die(new PagamozUsageError("unknown_provider", `Unknown provider ${JSON.stringify(provider)}.`));

export const liveRefunds: Layer.Layer<Refunds, never, Mpesa> = Layer.effect(
  Refunds,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Refunds.create")(function* (request) {
        if (request.provider !== "mpesa") return yield* unknownProvider(request.provider);
        const refund = yield* getOrDie(MpesaRules.parseRefund(request));
        return yield* mpesa.refund(refund);
      }),
      check: Effect.fn("Refunds.check")(function* (request) {
        if (request.provider !== "mpesa") return yield* unknownProvider(request.provider);
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkRefund(reference);
      }),
    };
  }),
);
