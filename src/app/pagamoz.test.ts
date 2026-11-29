import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";

import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { describe, expect, expectTypeOf, it } from "vitest";

import { liveHttpClient } from "@/app/pagamoz.layer";
import { Pagamoz, PagamozUsageError, Phone } from "@/app/pagamoz.main";

// The front door: configuration checked at startup, and the types narrowing the
// interface to what is configured. The `@ts-expect-error` lines are checked by
// `pnpm typecheck`; an expected error that stops happening fails it.

const publicKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .publicKey.export({ format: "der", type: "spki" })
  .toString("base64");

const sandbox = {
  environment: "sandbox",
  apiKey: "aaaabbbbccccddddeeeeffff00001111",
  publicKey,
  serviceProviderCode: "171717",
} as const;

const refunds = { securityCredential: "Mpesa2019", initiatorIdentifier: "MPesa2018" };

const ecPublicKey = generateKeyPairSync("ec", { namedCurve: "P-256" })
  .publicKey.export({ format: "der", type: "spki" })
  .toString("base64");

describe("configuration", () => {
  it("accepts a sandbox configuration", () => {
    expect(() => new Pagamoz({ mpesa: sandbox })).not.toThrow();
  });

  it("needs no credentials in the fake environment", () => {
    expect(() => new Pagamoz({ mpesa: { environment: "fake" } })).not.toThrow();
  });

  it.each([
    ["a missing API key", { ...sandbox, apiKey: "" }],
    ["an API key of the wrong length", { ...sandbox, apiKey: "aaaabbbbcccc" }],
    ["an API key with spaces", { ...sandbox, apiKey: "aaaabbbbccccdddd eeeeffff0000111" }],
    ["a public key that isn't one", { ...sandbox, publicKey: "bm90IGEga2V5" }],
    ["a public key that isn't RSA", { ...sandbox, publicKey: ecPublicKey }],
    ["a malformed service provider code", { ...sandbox, serviceProviderCode: "17-17" }],
    ["an unknown environment", { ...sandbox, environment: "staging" }],
    ["a zero confirmation wait", { ...sandbox, confirmationTimeoutMs: 0 }],
    ["incomplete refund credentials", { ...sandbox, refunds: { securityCredential: "Mpesa2019" } }],
  ])("throws at startup for %s", (_, mpesa) => {
    // @ts-expect-error -- each of these is invalid on purpose.
    expect(() => new Pagamoz({ mpesa })).toThrow(expect.objectContaining({ code: "invalid_config" }));
  });

  it("throws when no provider is configured", () => {
    // @ts-expect-error -- at least one provider is required.
    expect(() => new Pagamoz({})).toThrow(expect.objectContaining({ code: "invalid_config" }));
  });

  it("throws a PagamozUsageError that callers can check with instanceof", () => {
    // @ts-expect-error -- an unknown environment is invalid on purpose.
    expect(() => new Pagamoz({ mpesa: { environment: "staging" } })).toThrow(PagamozUsageError);
  });

  it.each([
    ["the public key is invalid", "secretsecretsecretsecretsecret12", "bm90IGEga2V5"],
    ["the API key itself is malformed", "secret-secret-secret-secret-1234", publicKey],
  ])("never puts the API key in its errors when %s", (_, apiKey, key) => {
    let message = "";
    try {
      new Pagamoz({ mpesa: { ...sandbox, apiKey, publicKey: key } });
    } catch (error) {
      message = String(error);
    }
    expect(message).not.toBe("");
    expect(message).not.toContain(apiKey);
  });
});

describe("the real HTTP client", () => {
  // A followed 307 would send a Charge's POST twice, so it must come back instead.
  it.each(["POST", "PUT"] as const)("never follows a redirect, so a %s is sent once", async (method) => {
    let received = 0;
    const server = createServer((request, response) => {
      received += 1;
      response.writeHead(307, { Location: request.url ?? "/" }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("The server has no port.");
      const { port } = address;
      const status = await Effect.runPromise(
        HttpClient.execute(
          HttpClientRequest.make(method)(`http://127.0.0.1:${port}/ipg/`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ input_Amount: "1" }),
          ),
        ).pipe(
          Effect.map((response) => response.status),
          Effect.provide(liveHttpClient),
        ),
      );
      expect(status).toBe(307);
      expect(received).toBe(1);
    } finally {
      server.close();
    }
  });
});

describe("mistakes in a request", () => {
  it("reject the promise with a PagamozUsageError and a code", async () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });
    const attempt = pagamoz.charges.create({
      provider: "mpesa",
      amount: { value: "500,00", currency: "MZN" },
      reference: "order1",
      phone: "841234567",
    });
    await expect(attempt).rejects.toBeInstanceOf(PagamozUsageError);
    await expect(attempt).rejects.toMatchObject({ code: "invalid_amount" });
  });

  it("reject with a PagamozUsageError when a JavaScript caller leaves the amount out", async () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });
    // @ts-expect-error -- the amount is required.
    const attempt = pagamoz.charges.create({ provider: "mpesa", reference: "order1", phone: "841234567" });
    await expect(attempt).rejects.toMatchObject({ name: "PagamozUsageError", code: "invalid_amount" });
  });

  it("reject with a PagamozUsageError when a JavaScript caller passes no request", async () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake", refunds } });
    // @ts-expect-error -- a request is required.
    const charge = pagamoz.charges.create(undefined);
    // @ts-expect-error -- a request is required.
    const refund = pagamoz.refunds.check(null);
    await expect(charge).rejects.toMatchObject({ name: "PagamozUsageError", code: "unknown_provider" });
    await expect(refund).rejects.toMatchObject({ name: "PagamozUsageError", code: "unknown_provider" });
  });
});

describe("refunds", () => {
  it("exist when refund credentials are configured", () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake", refunds } });
    expect(typeof pagamoz.refunds.create).toBe("function");
  });

  it("don't exist without refund credentials", () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });
    // @ts-expect-error -- refunds aren't configured, so the property doesn't exist.
    expect(pagamoz.refunds).toBeUndefined();
  });
});

describe("the editor allows only what is configured", () => {
  const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });

  it("accepts only configured providers", () => {
    expectTypeOf(pagamoz.charges.create).parameter(0).toHaveProperty("provider").toEqualTypeOf<"mpesa">();
    // @ts-expect-error -- e-Mola isn't configured.
    const attempt = () => pagamoz.charges.check({ provider: "emola", reference: "order1" });
    expect(attempt).toBeTypeOf("function");
  });

  it("requires the phone number for M-Pesa", () => {
    const withoutPhone = {
      provider: "mpesa",
      amount: { value: "5", currency: "MZN" },
      reference: "order1",
    } as const;
    // @ts-expect-error -- M-Pesa needs the Payer's phone.
    const attempt = () => pagamoz.charges.create(withoutPhone);
    expect(attempt).toBeTypeOf("function");
  });

  it("accepts only the currencies M-Pesa takes", () => {
    const attempt = () =>
      pagamoz.charges.create({
        provider: "mpesa",
        // @ts-expect-error -- M-Pesa takes only meticais.
        amount: { value: "5", currency: "USD" },
        reference: "order1",
        phone: "841234567",
      });
    expect(attempt).toBeTypeOf("function");
  });

  it("makes every result be handled", async () => {
    const charge = await pagamoz.charges.create({
      provider: "mpesa",
      amount: { value: "5", currency: "MZN" },
      reference: "order1",
      phone: "841234567",
    });
    expectTypeOf(charge.status).toEqualTypeOf<"paid" | "failed" | "pending">();
  });
});

describe("Phone.parse", () => {
  it("returns the 9-digit number for a checkout form", () => {
    expect(Phone.parse("+258 84 123 4567")).toBe("841234567");
  });

  it("returns undefined for a number that can't be valid", () => {
    expect(Phone.parse("84 123")).toBeUndefined();
  });
});
