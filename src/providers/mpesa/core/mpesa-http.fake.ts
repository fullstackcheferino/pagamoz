import { constants, type KeyObject, privateDecrypt, randomBytes } from "node:crypto";

import { Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http";

import { findScenario, type MpesaScenario } from "@/providers/mpesa/core/mpesa-scenario.model";
import type { MpesaRefundCredentials } from "@/providers/mpesa/core/mpesa-config.model";
import { documented, type MpesaResponse, recorded } from "@/providers/mpesa/core/mpesa-sandbox.fixture";
import * as PhoneNumber from "@/shared/phone/core/phone.model";

// A scripted M-Pesa that stands in for the network in pagamoz's own tests. It
// replaces Effect's HTTP client, so the live M-Pesa code runs unchanged: tokens,
// ports, request bodies and the translation of every answer. It replays the
// sandbox's recorded responses and the documented ones it can't trigger on demand,
// keyed on the same special phone numbers as the fake.

export interface MpesaStandIn {
  /** The private half of the key pair whose public half pagamoz is configured with. */
  readonly privateKey: KeyObject;
  readonly apiKey: string;
  readonly serviceProviderCode: string;
  readonly refunds: MpesaRefundCredentials;
}

type Settled = "paid" | "pending" | "cancelled" | "failed";

type Held =
  | {
      readonly kind: "charge";
      readonly scenario: MpesaScenario;
      readonly settled: Settled;
      readonly minor: number;
      refundedMinor: number;
      checks: number;
    }
  | { readonly kind: "refund" };

const ports = { charge: "18352", query: "18353", reversal: "18354" } as const;

const makeId = (): string => randomBytes(5).toString("hex").toUpperCase();

// What fetch's own failures look like: the network error sits in `cause`.
const fetchFailure = (code: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });

const fail = (request: HttpClientRequest.HttpClientRequest, code: string) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, cause: fetchFailure(code) }),
    }),
  );

const respond = (request: HttpClientRequest.HttpClientRequest, response: MpesaResponse) =>
  Effect.succeed(
    HttpClientResponse.fromWeb(
      request,
      new Response(JSON.stringify(response.body), { status: response.httpStatus }),
    ),
  );

const readJson = (request: HttpClientRequest.HttpClientRequest): Record<string, unknown> => {
  if (request.body._tag !== "Uint8Array") return {};
  const parsed: unknown = JSON.parse(new TextDecoder().decode(request.body.body));
  return typeof parsed === "object" && parsed !== null ? Object.fromEntries(Object.entries(parsed)) : {};
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

// M-Pesa amounts are strings such as "500" or "500.50".
const readMinor = (amount: string): number | undefined => {
  const match = /^([1-9]\d*)(?:\.(\d{1,2}))?$/.exec(amount);
  return match === null ? undefined : Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
};

export const fakeMpesaHttp = (standIn: MpesaStandIn): Layer.Layer<HttpClient.HttpClient> =>
  Layer.sync(HttpClient.HttpClient, () => {
    const held = new Map<string, Held>();
    const chargesByTransactionId = new Map<string, string>();
    const queryReferences = new Set<string>();

    const isAuthorized = (request: HttpClientRequest.HttpClientRequest): boolean => {
      const token = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
      if (request.headers.origin === undefined) return false;
      try {
        const apiKey = privateDecrypt(
          { key: standIn.privateKey, padding: constants.RSA_PKCS1_PADDING },
          Buffer.from(token, "base64"),
        ).toString();
        return apiKey === standIn.apiKey;
      } catch {
        return false;
      }
    };

    const charge = (request: HttpClientRequest.HttpClientRequest) => {
      const body = readJson(request);
      const reference = text(body.input_ThirdPartyReference);
      const description = text(body.input_TransactionReference);
      const msisdn = text(body.input_CustomerMSISDN);
      const phone = /^2588[45]\d{7}$/.test(msisdn)
        ? Result.getOrUndefined(PhoneNumber.parse(msisdn))
        : undefined;
      const minor = readMinor(text(body.input_Amount));
      if (text(body.input_ServiceProviderCode) !== standIn.serviceProviderCode) {
        return respond(request, documented.invalidShortcode(reference));
      }
      if (!/^\w{1,20}$/.test(reference))
        return respond(request, documented.invalidThirdPartyReference(reference));
      if (description.length < 1 || description.length > 20) {
        return respond(request, documented.invalidTransactionReference(reference));
      }
      if (phone === undefined) return respond(request, documented.invalidMsisdn(reference));
      if (minor === undefined) return respond(request, documented.invalidAmount(reference));
      if (held.has(reference)) return respond(request, recorded.duplicate(reference));

      // There is no known M-Pesa code for a wallet limit, so the stand-in treats that number as an ordinary one.
      const scenario = findScenario(phone);
      const hold = (settled: Settled): string => {
        const transactionId = makeId();
        held.set(reference, { kind: "charge", scenario, settled, minor, refundedMinor: 0, checks: 0 });
        if (settled === "paid") chargesByTransactionId.set(transactionId, reference);
        return transactionId;
      };
      switch (scenario) {
        case "insufficient_funds":
          hold("failed");
          return respond(request, documented.insufficientBalance(reference));
        case "cancelled_by_payer":
          hold("cancelled");
          return respond(request, documented.cancelledByCustomer(reference));
        case "rejected":
          hold("failed");
          return respond(request, documented.transactionFailed(reference));
        case "invalid_phone":
          hold("failed");
          return respond(request, documented.invalidMsisdn(reference));
        case "provider_unreachable":
          return fail(request, "ECONNREFUSED");
        case "provider_overloaded":
          return respond(request, documented.overloaded(reference));
        case "payer_timeout":
          // The Payer confirms after pagamoz has stopped waiting.
          hold("paid");
          return Effect.never;
        case "connection_dropped":
          hold("paid");
          return fail(request, "UND_ERR_SOCKET");
        case "provider_error":
          hold("paid");
          return respond(request, documented.internalError(reference));
        case "unknown_status":
          hold("pending");
          return respond(request, documented.unknownStatus(reference));
        default:
          return respond(request, recorded.paid(reference, hold("paid")));
      }
    };

    const query = (request: HttpClientRequest.HttpClientRequest, url: URL) => {
      const queryReference = url.searchParams.get("input_ThirdPartyReference") ?? "";
      const reference = url.searchParams.get("input_QueryReference") ?? "";
      const conversationId = makeId();
      if (url.searchParams.get("input_ServiceProviderCode") !== standIn.serviceProviderCode) {
        return respond(request, documented.invalidShortcode(queryReference));
      }
      if (queryReferences.has(queryReference)) return respond(request, recorded.duplicate(queryReference));
      queryReferences.add(queryReference);
      const record = held.get(reference);
      if (record === undefined)
        return respond(request, recorded.missingReference(queryReference, conversationId));
      if (record.kind === "refund") {
        return respond(request, recorded.status(queryReference, conversationId, "Completed"));
      }
      record.checks += 1;
      if (record.scenario === "check_drops_always") return fail(request, "UND_ERR_SOCKET");
      if (record.scenario === "check_drops_once" && record.checks === 1) return fail(request, "ECONNRESET");
      const status = { paid: "Completed", pending: "N/A", cancelled: "Cancelled", failed: "Failed" }[
        record.settled
      ];
      return respond(request, recorded.status(queryReference, conversationId, status));
    };

    const reversal = (request: HttpClientRequest.HttpClientRequest) => {
      const body = readJson(request);
      const reference = text(body.input_ThirdPartyReference);
      if (
        text(body.input_SecurityCredential) !== standIn.refunds.securityCredential ||
        text(body.input_InitiatorIdentifier) !== standIn.refunds.initiatorIdentifier
      ) {
        return respond(request, documented.invalidSecurityCredential(reference));
      }
      if (!/^\w{1,20}$/.test(reference))
        return respond(request, documented.invalidThirdPartyReference(reference));
      if (held.has(reference)) return respond(request, recorded.duplicate(reference));
      const chargeReference = chargesByTransactionId.get(text(body.input_TransactionID));
      const charge = chargeReference === undefined ? undefined : held.get(chargeReference);
      if (charge?.kind !== "charge") return respond(request, documented.invalidTransactionId(reference));
      const remaining = charge.minor - charge.refundedMinor;
      const minor =
        body.input_ReversalAmount === undefined ? remaining : readMinor(text(body.input_ReversalAmount));
      if (minor === undefined || minor <= 0 || minor > remaining) {
        return respond(request, documented.invalidAmount(reference));
      }
      charge.refundedMinor += minor;
      held.set(reference, { kind: "refund" });
      if (charge.scenario === "refund_drops") return fail(request, "UND_ERR_SOCKET");
      return respond(request, {
        httpStatus: 200,
        body: {
          output_ConversationID: makeId(),
          output_ReversalTransactionID: makeId(),
          output_ResponseCode: "INS-0",
          output_ResponseDesc: "Request processed successfully",
          output_ThirdPartyReference: reference,
        },
      });
    };

    return HttpClient.make((request, url) => {
      if (!isAuthorized(request)) return respond(request, documented.invalidApiKey(""));
      const route = `${request.method} ${url.port} ${url.pathname}`;
      if (route === `POST ${ports.charge} /ipg/v1x/c2bPayment/singleStage/`) return charge(request);
      if (route === `GET ${ports.query} /ipg/v1x/queryTransactionStatus/`) return query(request, url);
      if (route === `PUT ${ports.reversal} /ipg/v1x/reversal/`) return reversal(request);
      return respond(request, documented.notAuthorized(""));
    });
  });
