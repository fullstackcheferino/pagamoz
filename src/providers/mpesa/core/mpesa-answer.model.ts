import { Option, Schema } from "effect";

import type {
  ChargeChecked,
  ChargeCreated,
  FailureReason,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";

// Translating M-Pesa's answers into provider-neutral outcomes. M-Pesa's code list
// isn't authoritative (research §2.6 and §7), so the tables below are plain data
// that is easy to adjust. The rule behind them is that anything pagamoz can't be sure
// of is Pending, never failed, so a Payer who has paid is never told to pay again.

/** What came back from one request to M-Pesa. */
export type Reply =
  /** M-Pesa answered with an HTTP status and maybe a readable body. */
  | { readonly _tag: "Answered"; readonly httpStatus: number; readonly body: MpesaBody | undefined }
  /** The connection never opened, so nothing reached M-Pesa. */
  | { readonly _tag: "NotSent" }
  /** The request may have reached M-Pesa, but no answer came back. */
  | { readonly _tag: "Lost" };

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));

const MpesaBodySchema = Schema.Struct({
  output_ResponseCode: Text,
  output_ResponseDesc: Text,
  output_TransactionID: Text,
  output_ConversationID: Text,
  output_ThirdPartyReference: Text,
  output_ResponseTransactionStatus: Text,
  output_ReversalTransactionID: Text,
  output_error: Text,
});

type MpesaBody = typeof MpesaBodySchema.Type;

const decodeBody = Schema.decodeUnknownOption(MpesaBodySchema);

/** Reads a response body. Anything that isn't M-Pesa's JSON, such as a firewall's HTML page, is undefined. */
export const readBody = (text: string): MpesaBody | undefined => {
  try {
    return Option.getOrUndefined(decodeBody(JSON.parse(text)));
  } catch {
    return undefined;
  }
};

/** What an answer to creating a Charge or Refund means. */
type CreateVerdict = "succeeded" | "pending" | FailureReason;

// Codes not listed here are Pending: an unknown answer can't prove nothing happened.
// No code is known for a wallet limit, so M-Pesa never yields limit_exceeded yet.
const createVerdicts: Readonly<Record<string, CreateVerdict>> = {
  "INS-0": "succeeded",
  // Internal error, request timeout and unknown status: the outcome is unknown.
  // INS-1 is also known to hide real failures such as insufficient funds.
  "INS-1": "pending",
  "INS-9": "pending",
  "INS-23": "pending",
  "INS-5": "cancelled_by_payer",
  "INS-10": "duplicate_reference",
  "INS-16": "provider_unavailable",
  "INS-2006": "insufficient_funds",
  "INS-2051": "invalid_phone",
  "INS-996": "invalid_phone",
  "INS-2": "rejected",
  "INS-4": "rejected",
  "INS-6": "rejected",
  "INS-13": "rejected",
  "INS-14": "rejected",
  "INS-15": "rejected",
  "INS-17": "rejected",
  "INS-18": "rejected",
  "INS-19": "rejected",
  "INS-20": "rejected",
  "INS-21": "rejected",
  "INS-22": "rejected",
  "INS-24": "rejected",
  "INS-25": "rejected",
  "INS-26": "rejected",
  "INS-993": "rejected",
  "INS-994": "rejected",
  "INS-995": "rejected",
  "INS-997": "rejected",
  "INS-998": "rejected",
  "INS-2001": "rejected",
  "INS-2002": "rejected",
  "INS-2057": "rejected",
};

/** What `output_ResponseTransactionStatus` means for the Charge or Refund looked up. */
type CheckVerdict = "succeeded" | "pending" | FailureReason;

// Statuses not listed here, such as N/A or Pending, are Pending.
const checkVerdicts: Readonly<Record<string, CheckVerdict>> = {
  Completed: "succeeded",
  Cancelled: "cancelled_by_payer",
  Expired: "cancelled_by_payer",
  Failed: "rejected",
};

// The sandbox answers a status query for a Reference it has never seen with
// INS-20 "Missing Reference". INS-20 is documented as "Not All Parameters
// Provided", which says nothing about the Charge, so only the observed message
// means not found. not_found tells a caller it may charge again, so it has to be sure.
const notFound = { code: "INS-20", message: "missing reference" } as const;

// Own keys only, so a code such as "constructor" can't pick up something inherited.
const lookUp = <V>(table: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

const present = (text: string | null | undefined): string | undefined =>
  text === null || text === undefined || text.trim() === "" ? undefined : text.trim();

interface Reading {
  readonly providerCode: string | undefined;
  readonly providerMessage: string | undefined;
  readonly body: MpesaBody | undefined;
}

const read = (reply: Reply): Reading => {
  const body = reply._tag === "Answered" ? reply.body : undefined;
  return {
    providerCode: present(body?.output_ResponseCode),
    providerMessage: present(body?.output_ResponseDesc) ?? present(body?.output_error),
    body,
  };
};

const isOk = (reply: Reply): boolean =>
  reply._tag === "Answered" && reply.httpStatus >= 200 && reply.httpStatus < 300;

// A redirect or a 421 Misdirected Request says the request reached the wrong
// place, so its body isn't M-Pesa's answer to it. Redirects are never followed,
// so the request is never sent twice, and the outcome stays unknown. For a check,
// that matters most: a misdirected "Missing Reference" can't prove M-Pesa never
// received the Reference.
const isMisdirected = (reply: Reply): boolean =>
  reply._tag === "Answered" &&
  ((reply.httpStatus >= 300 && reply.httpStatus < 400) || reply.httpStatus === 421);

const verdictOfCreate = (reply: Reply, providerCode: string | undefined): CreateVerdict => {
  if (reply._tag === "NotSent") return "provider_unavailable";
  if (reply._tag === "Lost" || isMisdirected(reply) || providerCode === undefined) return "pending";
  const verdict = lookUp(createVerdicts, providerCode) ?? "pending";
  // A success code on an error status is a contradiction, so it proves nothing.
  return verdict === "succeeded" && !isOk(reply) ? "pending" : verdict;
};

export const describeCharge = (reply: Reply, reference: string): ChargeCreated => {
  const { providerCode, providerMessage, body } = read(reply);
  const answer = { reference, providerCode, providerMessage };
  const verdict = verdictOfCreate(reply, providerCode);
  const transactionId = present(body?.output_TransactionID);
  if (verdict === "succeeded") {
    // Paid without a transaction ID would leave nothing to refund, so check later instead.
    return transactionId === undefined
      ? { status: "pending", ...answer }
      : { status: "paid", transactionId, ...answer };
  }
  if (verdict === "pending") return { status: "pending", ...answer };
  return { status: "failed", reason: verdict, ...answer };
};

export const describeRefund = (reply: Reply, reference: string): RefundCreated => {
  const { providerCode, providerMessage, body } = read(reply);
  const answer = { reference, providerCode, providerMessage };
  const verdict = verdictOfCreate(reply, providerCode);
  if (verdict === "succeeded") {
    const transactionId = present(body?.output_ReversalTransactionID) ?? present(body?.output_TransactionID);
    return { status: "refunded", transactionId, ...answer };
  }
  if (verdict === "pending") return { status: "pending", ...answer };
  return { status: "failed", reason: verdict, ...answer };
};

type CheckReading =
  | { readonly verdict: "not_found" | "pending" }
  | { readonly verdict: Exclude<CheckVerdict, "pending">; readonly body: MpesaBody | undefined };

// A query that fails says nothing about the Charge itself, so every failure of the
// query, including a configuration problem, is Pending rather than failed.
const verdictOfCheck = (reading: Reading, reply: Reply): CheckReading => {
  if (reply._tag !== "Answered" || isMisdirected(reply)) return { verdict: "pending" };
  if (reading.providerCode === notFound.code && reading.providerMessage?.toLowerCase() === notFound.message) {
    return { verdict: "not_found" };
  }
  if (reading.providerCode !== "INS-0" || !isOk(reply)) return { verdict: "pending" };
  const status = present(reply.body?.output_ResponseTransactionStatus);
  const verdict = status === undefined ? "pending" : (lookUp(checkVerdicts, status) ?? "pending");
  return verdict === "pending" ? { verdict } : { verdict, body: reply.body };
};

export const describeChargeCheck = (reply: Reply, reference: string): ChargeChecked => {
  const reading = read(reply);
  const { providerCode, providerMessage } = reading;
  const answer = { reference, providerCode, providerMessage };
  const checked = verdictOfCheck(reading, reply);
  switch (checked.verdict) {
    case "not_found":
      return { status: "not_found", ...answer };
    case "pending":
      return { status: "pending", ...answer };
    case "succeeded":
      return { status: "paid", transactionId: present(checked.body?.output_TransactionID), ...answer };
    default:
      return { status: "failed", reason: checked.verdict, ...answer };
  }
};

export const describeRefundCheck = (reply: Reply, reference: string): RefundChecked => {
  const reading = read(reply);
  const { providerCode, providerMessage } = reading;
  const answer = { reference, providerCode, providerMessage };
  const checked = verdictOfCheck(reading, reply);
  switch (checked.verdict) {
    case "not_found":
      return { status: "not_found", ...answer };
    case "pending":
      return { status: "pending", ...answer };
    case "succeeded":
      return {
        status: "refunded",
        transactionId:
          present(checked.body?.output_ReversalTransactionID) ?? present(checked.body?.output_TransactionID),
        ...answer,
      };
    default:
      return { status: "failed", reason: checked.verdict, ...answer };
  }
};
