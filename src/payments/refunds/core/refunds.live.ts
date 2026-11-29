import { Effect, Layer } from "effect";

import { Refunds } from "@/payments/refunds/core/refunds.service";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import { getOrDie, PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

// Requests come from JavaScript callers too, so even their shape is unchecked.
const providerOf = (request: unknown): unknown =>
  typeof request === "object" && request !== null && "provider" in request ? request.provider : undefined;

const unknownProvider = (request: unknown) =>
  Effect.die(
    new PagamozUsageError("unknown_provider", `Unknown provider ${JSON.stringify(providerOf(request))}.`),
  );

export const liveRefunds: Layer.Layer<Refunds, never, Mpesa> = Layer.effect(
  Refunds,
  Effect.gen(function* () {
    const mpesa = yield* Mpesa;
    return {
      create: Effect.fn("Refunds.create")(function* (request) {
        if (providerOf(request) !== "mpesa") return yield* unknownProvider(request);
        const refund = yield* getOrDie(MpesaRules.parseRefund(request));
        return yield* mpesa.refund(refund);
      }),
      check: Effect.fn("Refunds.check")(function* (request) {
        if (providerOf(request) !== "mpesa") return yield* unknownProvider(request);
        const reference = yield* getOrDie(MpesaRules.parseReference(request.reference));
        return yield* mpesa.checkRefund(reference);
      }),
    };
  }),
);
