import type { MpesaChargeRequest } from "@/providers/mpesa/core/mpesa.model";

/** The Providers pagamoz can take money through. */
export type ProviderName = "mpesa";

interface ChargeRequests {
  readonly mpesa: MpesaChargeRequest;
}

/** A request to create a Charge: the fields every Provider shares, plus its own. */
export type ChargeRequest<P extends ProviderName = ProviderName> = ChargeRequests[P];

/** A request to find out what happened to a Charge, by its Reference. */
export interface ChargeCheckRequest<P extends ProviderName = ProviderName> {
  readonly provider: P;
  readonly reference: string;
}
