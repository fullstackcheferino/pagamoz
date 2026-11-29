import { Context, type Effect } from "effect";

import type { RefundCheckRequest, RefundRequest } from "@/payments/refunds/core/refund.model";
import type { RefundChecked, RefundCreated } from "@/shared/outcomes/core/outcome.model";

/** Returning money: creating a Refund of a paid Charge and checking what happened to it. */
export class Refunds extends Context.Service<
  Refunds,
  {
    readonly create: (request: RefundRequest) => Effect.Effect<RefundCreated>;
    readonly check: (request: RefundCheckRequest) => Effect.Effect<RefundChecked>;
  }
>()("pagamoz/Refunds") {}
