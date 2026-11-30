import { randomBytes } from "node:crypto";

import { Duration, Effect, Layer, Option, Schedule } from "effect";
import { HttpClient, type HttpClientError, HttpClientRequest } from "effect/http";

import * as MpesaAnswer from "@/providers/mpesa/core/mpesa-answer.model";
import * as MpesaConfig from "@/providers/mpesa/core/mpesa-config.model";
import * as MpesaRules from "@/providers/mpesa/core/mpesa.model";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";
import * as Usage from "@/shared/usage/core/usage.model";

const hosts = {
  sandbox: "https://api.sandbox.vm.co.mz",
  production: "https://api.vm.co.mz",
} as const;

// Every M-Pesa operation is a separate service on its own port of the same host.
// The trailing slashes are part of every known implementation.
const endpoints = {
  charge: { port: 18352, path: "/ipg/v1x/c2bPayment/singleStage/" },
  query: { port: 18353, path: "/ipg/v1x/queryTransactionStatus/" },
  reversal: { port: 18354, path: "/ipg/v1x/reversal/" },
} as const;

// Status queries answered in 0.3–3 s in the sandbox, which also drops connections
// now and then (research §6.9). Only queries retry: they are safe to repeat.
const queryAttemptTimeout = Duration.seconds(20);
const queryRetry = { schedule: Schedule.exponential("100 millis"), times: 3 } as const;

// Network failures that mean the request never left this machine, so nothing was charged.
const notSentCodes = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

// The network failure may sit a few `cause`s deep, depending on the HTTP client.
const hasNotSentCode = (cause: unknown): boolean => {
  let current: unknown = cause;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
    if ("code" in current && typeof current.code === "string" && notSentCodes.has(current.code)) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
};

const replyOfError = (error: HttpClientError.HttpClientError): MpesaAnswer.Reply =>
  error.reason._tag === "TransportError" && hasNotSentCode(error.reason.cause)
    ? { _tag: "NotSent" }
    : { _tag: "Lost" };

const lost: MpesaAnswer.Reply = { _tag: "Lost" };

// M-Pesa's gateway only checks that an Origin header is present: the sandbox gives
// the same answer for `developer.mpesa.vm.co.mz`, `*` and `https://example.com`, and
// refuses a request without one (research §2.3). So pagamoz always sends `*`.
// Production hasn't been tried yet; confirm it on the first production charge.
const origin = "*";

// A fresh third-party reference for each status query, in case M-Pesa treats a
// reused one as a duplicate request.
const makeQueryReference = (): string => `q${randomBytes(9).toString("hex")}`;

export const liveMpesa = (
  settings: MpesaConfig.MpesaLiveSettings,
): Layer.Layer<Mpesa, never, HttpClient.HttpClient> =>
  Layer.effect(
    Mpesa,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const publicKey = MpesaConfig.readPublicKey(settings.publicKey);
      const host = hosts[settings.environment];

      // A new token for every request.
      const makeHeaders = () => ({
        Authorization: `Bearer ${MpesaConfig.encryptApiKey(publicKey, settings.apiKey)}`,
        Origin: origin,
        "Content-Type": "application/json",
      });

      const urlOf = (endpoint: keyof typeof endpoints) =>
        `${host}:${endpoints[endpoint].port}${endpoints[endpoint].path}`;

      // Builds the request lazily, so a retried query gets a new token and reference.
      const send = (makeRequest: () => HttpClientRequest.HttpClientRequest) =>
        Effect.suspend(() => http.execute(makeRequest())).pipe(
          Effect.flatMap((response) =>
            Effect.map(
              response.text,
              (text): MpesaAnswer.Reply => ({
                _tag: "Answered",
                httpStatus: response.status,
                body: MpesaAnswer.readBody(text),
              }),
            ),
          ),
          // A request pagamoz can't even build is a bug in pagamoz, not a network problem.
          Effect.catch((error) =>
            error.reason._tag === "EncodeError" || error.reason._tag === "InvalidUrlError"
              ? Effect.die(error)
              : Effect.fail(error),
          ),
        );

      // Creating a Charge or Refund is sent once. If no answer comes back in time,
      // the outcome is unknown, so it is Pending.
      const sendOnce = (makeRequest: () => HttpClientRequest.HttpClientRequest, timeout: Duration.Duration) =>
        send(makeRequest).pipe(
          Effect.timeoutOption(timeout),
          Effect.map(Option.getOrElse(() => lost)),
          Effect.catch((error) => Effect.succeed(replyOfError(error))),
        );

      const query = (reference: string) =>
        send(() =>
          HttpClientRequest.get(urlOf("query")).pipe(
            HttpClientRequest.setHeaders(makeHeaders()),
            HttpClientRequest.setUrlParams({
              input_ThirdPartyReference: makeQueryReference(),
              input_QueryReference: reference,
              input_ServiceProviderCode: settings.serviceProviderCode,
            }),
          ),
        ).pipe(
          Effect.timeout(queryAttemptTimeout),
          Effect.retry(queryRetry),
          Effect.catch(() => Effect.succeed(lost)),
        );

      return {
        charge: Effect.fn("Mpesa.charge")(function* (request) {
          const parsed = yield* Usage.getOrDie(MpesaRules.parseCharge(request));
          // A phone number that isn't M-Pesa's: there is nothing to send.
          if (parsed._tag === "InvalidPhone") return parsed.failed;
          const { charge } = parsed;
          return yield* sendOnce(
            () =>
              HttpClientRequest.post(urlOf("charge")).pipe(
                HttpClientRequest.setHeaders(makeHeaders()),
                HttpClientRequest.bodyJsonUnsafe({
                  input_TransactionReference: charge.description,
                  input_CustomerMSISDN: MpesaRules.formatMsisdn(charge.phone),
                  input_Amount: MpesaRules.formatAmount(charge.money),
                  input_ThirdPartyReference: charge.reference,
                  input_ServiceProviderCode: settings.serviceProviderCode,
                }),
              ),
            Duration.millis(settings.confirmationTimeoutMs),
          ).pipe(Effect.map((reply) => MpesaAnswer.describeCharge(reply, charge.reference)));
        }),

        checkCharge: Effect.fn("Mpesa.checkCharge")(function* (input) {
          const reference = yield* Usage.getOrDie(MpesaRules.parseReference(input));
          return yield* query(reference).pipe(
            Effect.map((reply) => MpesaAnswer.describeChargeCheck(reply, reference)),
          );
        }),

        refund: Effect.fn("Mpesa.refund")(function* (request) {
          const refund = yield* Usage.getOrDie(MpesaRules.parseRefund(request));
          const credentials = settings.refunds;
          if (credentials === undefined) {
            return yield* Effect.die(
              new PagamozUsageError(
                "refunds_not_configured",
                "Refunds need mpesa.refunds credentials in the configuration.",
              ),
            );
          }
          return yield* sendOnce(
            () =>
              HttpClientRequest.put(urlOf("reversal")).pipe(
                HttpClientRequest.setHeaders(makeHeaders()),
                HttpClientRequest.bodyJsonUnsafe({
                  input_TransactionID: refund.transactionId,
                  input_SecurityCredential: credentials.securityCredential,
                  input_InitiatorIdentifier: credentials.initiatorIdentifier,
                  input_ThirdPartyReference: refund.reference,
                  input_ServiceProviderCode: settings.serviceProviderCode,
                  ...(refund.money === undefined
                    ? {}
                    : { input_ReversalAmount: MpesaRules.formatAmount(refund.money) }),
                }),
              ),
            Duration.millis(settings.confirmationTimeoutMs),
          ).pipe(Effect.map((reply) => MpesaAnswer.describeRefund(reply, refund.reference)));
        }),

        checkRefund: Effect.fn("Mpesa.checkRefund")(function* (input) {
          const reference = yield* Usage.getOrDie(MpesaRules.parseReference(input));
          return yield* query(reference).pipe(
            Effect.map((reply) => MpesaAnswer.describeRefundCheck(reply, reference)),
          );
        }),
      };
    }),
  );
