import { generateKeyPairSync } from "node:crypto";

import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";

import { makePagamoz } from "@/app/pagamoz.layer";
import { Pagamoz } from "@/app/pagamoz.main";
import { fakeMpesaHttp } from "@/providers/mpesa/core/mpesa-http.fake";
import { describeMpesaContract } from "@/providers/mpesa/core/mpesa.contract";

const refunds = { securityCredential: "Mpesa2019", initiatorIdentifier: "MPesa2018" };

describeMpesaContract({
  name: "the fake environment",
  make: () => new Pagamoz({ mpesa: { environment: "fake", refunds } }),
  paidPhone: "84 123 4567",
  scenarios: true,
  limitExceeded: true,
  refunds: true,
  chargeTimeoutMs: 5_000,
  testTimeoutMs: 5_000,
});

// A small key keeps the suite fast; M-Pesa's own is 4096 bits.
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const apiKey = "aaaabbbbccccddddeeeeffff00001111";
const serviceProviderCode = "171717";

describeMpesaContract({
  name: "the live M-Pesa code against a scripted M-Pesa",
  make: () =>
    makePagamoz(
      {
        mpesa: {
          environment: "sandbox",
          apiKey,
          publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
          serviceProviderCode,
          // Short, so the stand-in that never answers runs the wait out quickly.
          confirmationTimeoutMs: 50,
          refunds,
        },
      },
      fakeMpesaHttp({ privateKey, apiKey, serviceProviderCode, refunds }),
    ),
  paidPhone: "84 123 4567",
  scenarios: true,
  // M-Pesa has no known code for a wallet limit, so the live code can't produce limit_exceeded.
  limitExceeded: false,
  refunds: true,
  chargeTimeoutMs: 5_000,
  testTimeoutMs: 5_000,
});

// Answers the scripted M-Pesa doesn't give, each replayed for every request.
const answering = (httpStatus: number, body: unknown, headers: Record<string, string> = {}) => {
  const pagamoz = makePagamoz(
    {
      mpesa: {
        environment: "sandbox",
        apiKey,
        publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
        serviceProviderCode,
        refunds,
      },
    },
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(body), { status: httpStatus, headers }),
          ),
        ),
      ),
    ),
  );
  const { refunds: refundsClient } = pagamoz;
  if (refundsClient === undefined) throw new Error("Refunds are configured.");
  return { charges: pagamoz.charges, refunds: refundsClient };
};

const chargeRequest = {
  provider: "mpesa",
  amount: { value: "500", currency: "MZN" },
  reference: "order1",
  phone: "841234567",
} as const;

const refundRequest = { provider: "mpesa", reference: "refund1", transactionId: "TXN1" } as const;

describe("answers the live M-Pesa code can't be sure of", () => {
  it.each([
    ["claims success", "INS-0"],
    ["claims a refusal", "INS-2006"],
  ])("a redirect that %s leaves a Charge and a Refund Pending", async (_, code) => {
    const pagamoz = answering(
      307,
      { output_ResponseCode: code, output_TransactionID: "TXN2" },
      { Location: "https://example.com/" },
    );
    expect(await pagamoz.charges.create(chargeRequest)).toMatchObject({ status: "pending" });
    expect(await pagamoz.refunds.create(refundRequest)).toMatchObject({ status: "pending" });
  });

  it("a Charge timed out by M-Pesa (INS-9) is Pending", async () => {
    const pagamoz = answering(408, { output_ResponseCode: "INS-9", output_ResponseDesc: "Request timeout" });
    expect(await pagamoz.charges.create(chargeRequest)).toMatchObject({
      status: "pending",
      providerCode: "INS-9",
    });
  });

  it("a code that only exists on Object's prototype is Pending, not a failure", async () => {
    const pagamoz = answering(200, { output_ResponseCode: "constructor" });
    expect(await pagamoz.charges.create(chargeRequest)).toMatchObject({ status: "pending" });
  });

  it("a status that only exists on Object's prototype is Pending", async () => {
    const pagamoz = answering(200, {
      output_ResponseCode: "INS-0",
      output_ResponseTransactionStatus: "toString",
    });
    expect(await pagamoz.charges.check({ provider: "mpesa", reference: "order1" })).toMatchObject({
      status: "pending",
    });
  });

  // not_found tells a caller it may charge again, so only M-Pesa's "Missing Reference" means it.
  it("a lookup refused for any other INS-20 reason is Pending, not not_found", async () => {
    const pagamoz = answering(400, {
      output_ResponseCode: "INS-20",
      output_ResponseDesc: "Not All Parameters Provided. Please try again.",
    });
    expect(await pagamoz.charges.check({ provider: "mpesa", reference: "order1" })).toMatchObject({
      status: "pending",
    });
    expect(await pagamoz.refunds.check({ provider: "mpesa", reference: "refund1" })).toMatchObject({
      status: "pending",
    });
  });
});
