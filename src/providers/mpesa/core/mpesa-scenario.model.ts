import type { Phone } from "@/shared/phone/core/phone.model";

// Special M-Pesa numbers for the "fake" environment. The last four digits of an
// 84 or 85 number choose what happens, so a project can test every checkout branch.
// The scripted M-Pesa stand-in used in pagamoz's own tests reads the same table.

export type MpesaScenario =
  | "paid"
  | "insufficient_funds"
  | "cancelled_by_payer"
  | "limit_exceeded"
  | "provider_unreachable"
  | "provider_overloaded"
  | "rejected"
  | "invalid_phone"
  | "payer_timeout"
  | "connection_dropped"
  | "provider_error"
  | "unknown_status"
  | "check_drops_once"
  | "check_drops_always"
  | "refund_drops";

/** Keep this table in step with the README. */
const scenariosByEnding: Readonly<Record<string, MpesaScenario>> = {
  "0001": "insufficient_funds",
  "0002": "cancelled_by_payer",
  "0003": "limit_exceeded",
  "0004": "provider_unreachable",
  "0005": "rejected",
  "0006": "invalid_phone",
  "0007": "provider_overloaded",
  "0010": "payer_timeout",
  "0011": "connection_dropped",
  "0012": "provider_error",
  "0013": "unknown_status",
  "0020": "check_drops_once",
  "0021": "check_drops_always",
  "0030": "refund_drops",
};

/** Any number not in the table is paid. */
export const findScenario = (phone: Phone): MpesaScenario => scenariosByEnding[phone.slice(-4)] ?? "paid";
