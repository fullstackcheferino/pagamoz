import { Context, type Effect } from "effect";

import type { ChargeCheckRequest, ChargeRequest } from "@/payments/charges/core/charge.model";
import type { ChargeChecked, ChargeCreated } from "@/shared/outcomes/core/outcome.model";

/** Taking money: creating a Charge and checking what happened to it. */
export class Charges extends Context.Service<
  Charges,
  {
    readonly create: (request: ChargeRequest) => Effect.Effect<ChargeCreated>;
    readonly check: (request: ChargeCheckRequest) => Effect.Effect<ChargeChecked>;
  }
>()("pagamoz/Charges") {}
