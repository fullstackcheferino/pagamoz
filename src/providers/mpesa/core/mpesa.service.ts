import { Context, type Effect } from "effect";

import type { MpesaCharge, MpesaRefund } from "@/providers/mpesa/core/mpesa.model";
import type {
  ChargeChecked,
  ChargeCreated,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";

/**
 * M-Pesa as a Provider. It is the only place that knows M-Pesa's codes, ports and
 * formats. Every outcome is a value; nothing here fails except programmer mistakes,
 * which are defects.
 */
export class Mpesa extends Context.Service<
  Mpesa,
  {
    /** Takes money from the Payer. Never retried, so a lost reply can't become a second Charge. */
    readonly charge: (charge: MpesaCharge) => Effect.Effect<ChargeCreated>;
    /** Asks M-Pesa what happened to a Charge, by its Reference. */
    readonly checkCharge: (reference: string) => Effect.Effect<ChargeChecked>;
    /** Returns money from a paid Charge. Never retried. */
    readonly refund: (refund: MpesaRefund) => Effect.Effect<RefundCreated>;
    /** Asks M-Pesa what happened to a Refund, by its Reference. */
    readonly checkRefund: (reference: string) => Effect.Effect<RefundChecked>;
  }
>()("pagamoz/Mpesa") {}
