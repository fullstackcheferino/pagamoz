import type { ProviderName } from "@/shared/providers/core/provider.model";
import type { MpesaRefundRequest } from "@/providers/mpesa/core/mpesa.model";

interface RefundRequests {
  readonly mpesa: MpesaRefundRequest;
}

/** A request to return all or part of a paid Charge, with its own Reference. */
export type RefundRequest<P extends ProviderName = ProviderName> = RefundRequests[P];

/** A request to find out what happened to a Refund, by its Reference. */
export interface RefundCheckRequest<P extends ProviderName = ProviderName> {
  readonly provider: P;
  readonly reference: string;
}
