import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";

import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { describe, expect, expectTypeOf, it } from "vitest";

import { makePagamoz } from "@/app/pagamoz.layer";
import { Pagamoz, PagamozUsageError, Phone } from "@/app/pagamoz.main";
import { liveHttpClient } from "@/shared/http/core/http-client.live";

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
    ["a blank security credential", { ...sandbox, refunds: { ...refunds, securityCredential: "   " } }],
    [
      "an initiator with surrounding spaces",
      { ...sandbox, refunds: { ...refunds, initiatorIdentifier: " MPesa2018" } },
    ],
    [
      "a public key with characters outside Base64",
      { ...sandbox, publicKey: `${publicKey.slice(0, 40)}!${publicKey.slice(40)}` },
    ],
    [
      "a public key split over lines",
      { ...sandbox, publicKey: `${publicKey.slice(0, 64)}\n${publicKey.slice(64)}` },
    ],
    ["a public key with stray padding", { ...sandbox, publicKey: `${publicKey}=` }],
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
  it("never puts a refund credential in its errors", () => {
    const securityCredential = " secretCredential";
    let message = "";
    try {
      new Pagamoz({ mpesa: { ...sandbox, refunds: { ...refunds, securityCredential } } });
    } catch (error) {
      message = String(error);
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("secretCredential");
  });
});

describe("the real HTTP client", () => {
  interface Answer {
    readonly status: number;
    readonly body?: Record<string, string>;
    readonly encoding?: "gzip" | "deflate" | "br" | "compress";
  }

  const encoders = {
    gzip: gzipSync,
    deflate: deflateSync,
    br: brotliCompressSync,
    // Nothing decodes this, so the body is sent as is.
    compress: (content: Buffer) => content,
  };

  // A loopback server standing in for M-Pesa, giving every request the same answer.
  // A status of 0 never answers.
  const serve = async (answer: Answer) => {
    const received: Array<string> = [];
    const server = createServer((request, response) => {
      received.push(`${request.method} ${request.url}`);
      request.resume();
      request.on("end", () => {
        if (answer.status === 0) return;
        const json = Buffer.from(JSON.stringify(answer.body ?? {}));
        const headers = { "Content-Type": "application/json", Location: request.url ?? "/" };
        if (answer.encoding === undefined) {
          response.writeHead(answer.status, headers).end(json);
        } else {
          response
            .writeHead(answer.status, { ...headers, "Content-Encoding": answer.encoding })
            .end(encoders[answer.encoding](json));
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("The server has no port.");
    return {
      port: address.port,
      received,
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    };
  };

  // The live M-Pesa code on the real HTTP client, with every request sent to the loopback port.
  const makeLoopbackPagamoz = (port: number) => {
    const loopback = Layer.effect(
      HttpClient.HttpClient,
      Effect.map(HttpClient.HttpClient, (client) =>
        HttpClient.mapRequest(client, (request) =>
          HttpClientRequest.setUrl(request, `http://127.0.0.1:${port}${new URL(request.url).pathname}`),
        ),
      ),
    ).pipe(Layer.provide(liveHttpClient));
    const pagamoz = makePagamoz({ mpesa: { ...sandbox, confirmationTimeoutMs: 200, refunds } }, loopback);
    if (pagamoz.refunds === undefined) throw new Error("Refunds are configured.");
    return { charges: pagamoz.charges, refunds: pagamoz.refunds };
  };

  // Runs a test against a loopback server, and always closes it.
  const withServer = async (
    answer: Answer,
    test: (server: Awaited<ReturnType<typeof serve>>) => Promise<void>,
  ) => {
    const server = await serve(answer);
    try {
      await test(server);
    } finally {
      server.close();
    }
  };

  const charge = {
    provider: "mpesa",
    amount: { value: "500", currency: "MZN" },
    reference: "order1",
    phone: "841234567",
  } as const;

  const refund = { provider: "mpesa", reference: "refund1", transactionId: "TXN1" } as const;

  const paid = {
    output_ResponseCode: "INS-0",
    output_ResponseDesc: "Request processed successfully",
    output_TransactionID: "TXN2",
  };

  // fetch resends a request answered with 421 and follows 307 and 308, so each
  // would send a Charge or Refund twice. It must be sent once, and stay Pending
  // whatever the misdirected answer claims.
  it.each([
    [421, "success", paid],
    [421, "a refusal", { output_ResponseCode: "INS-2006", output_ResponseDesc: "Insufficient balance" }],
    [307, "success", paid],
    [308, "a refusal", { output_ResponseCode: "INS-10", output_ResponseDesc: "Duplicate Transaction" }],
  ])(
    "sends a Charge and a Refund answered %i with %s once, and leaves them Pending",
    async (status, _, body) => {
      await withServer({ status, body }, async (server) => {
        const pagamoz = makeLoopbackPagamoz(server.port);
        expect(await pagamoz.charges.create(charge)).toMatchObject({ status: "pending" });
        expect(await pagamoz.refunds.create(refund)).toMatchObject({ status: "pending" });
        expect(server.received).toEqual(["POST /ipg/v1x/c2bPayment/singleStage/", "PUT /ipg/v1x/reversal/"]);
      });
    },
  );

  // not_found tells a caller it may charge again, which a misdirected answer can't prove.
  it.each([421, 307])(
    'leaves a check answered %i with "Missing Reference" Pending, not not_found',
    async (status) => {
      const body = { output_ResponseCode: "INS-20", output_ResponseDesc: "Missing Reference" };
      await withServer({ status, body }, async (server) => {
        const pagamoz = makeLoopbackPagamoz(server.port);
        expect(await pagamoz.charges.check({ provider: "mpesa", reference: "order1" })).toMatchObject({
          status: "pending",
        });
        expect(await pagamoz.refunds.check({ provider: "mpesa", reference: "refund1" })).toMatchObject({
          status: "pending",
        });
      });
    },
  );

  it.each(["gzip", "deflate", "br"] as const)("reads a %s-compressed answer", async (encoding) => {
    await withServer({ status: 200, body: paid, encoding }, async (server) => {
      expect(await makeLoopbackPagamoz(server.port).charges.create(charge)).toMatchObject({
        status: "paid",
        transactionId: "TXN2",
      });
    });
  });

  it("leaves a Charge Pending when the answer is in an encoding it can't read", async () => {
    await withServer({ status: 200, body: paid, encoding: "compress" }, async (server) => {
      expect(await makeLoopbackPagamoz(server.port).charges.create(charge)).toMatchObject({
        status: "pending",
      });
      expect(server.received).toHaveLength(1);
    });
  });

  it("leaves a Charge Pending when no answer comes in time, without sending it again", async () => {
    await withServer({ status: 0 }, async (server) => {
      expect(await makeLoopbackPagamoz(server.port).charges.create(charge)).toMatchObject({
        status: "pending",
      });
      expect(server.received).toHaveLength(1);
    });
  });

  it("fails a Charge with provider_unavailable when the connection is refused", async () => {
    const server = await serve({ status: 200 });
    server.close();
    expect(await makeLoopbackPagamoz(server.port).charges.create(charge)).toMatchObject({
      status: "failed",
      reason: "provider_unavailable",
    });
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

  describe("with a BigInt where a string belongs, as a JavaScript caller might", () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });
    const charge = {
      provider: "mpesa",
      amount: { value: "500", currency: "MZN" },
      reference: "order1",
      phone: "841234567",
    } as const;

    it.each([
      ["provider", { ...charge, provider: 1n }, "unknown_provider"],
      ["reference", { ...charge, reference: 1n }, "invalid_reference"],
      ["amount", { ...charge, amount: { value: 500n, currency: "MZN" } }, "invalid_amount"],
      ["currency", { ...charge, amount: { value: "500", currency: 1n } }, "invalid_amount"],
      ["description", { ...charge, description: 1n }, "invalid_description"],
    ])("rejects a BigInt %s with a PagamozUsageError", async (_, request, code) => {
      // @ts-expect-error -- each of these is invalid on purpose.
      await expect(pagamoz.charges.create(request)).rejects.toMatchObject({
        name: "PagamozUsageError",
        code,
      });
    });

    it("rejects a revoked Proxy as the provider with a PagamozUsageError", async () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      // @ts-expect-error -- the provider must be a provider's name.
      await expect(pagamoz.charges.create({ ...charge, provider: proxy })).rejects.toMatchObject({
        name: "PagamozUsageError",
        code: "unknown_provider",
      });
    });

    it("fails a BigInt phone number with invalid_phone", async () => {
      // @ts-expect-error -- the phone number must be a string.
      expect(await pagamoz.charges.create({ ...charge, phone: 841234567n })).toMatchObject({
        status: "failed",
        reason: "invalid_phone",
      });
    });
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

  describe("with a revoked Proxy as the whole request, which throws when read", () => {
    const pagamoz = new Pagamoz({ mpesa: { environment: "fake", refunds } });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    // Each @ts-expect-error: a request must name its provider.
    it.each([
      // @ts-expect-error
      ["charges.create", () => pagamoz.charges.create(proxy)],
      // @ts-expect-error
      ["charges.check", () => pagamoz.charges.check(proxy)],
      // @ts-expect-error
      ["refunds.create", () => pagamoz.refunds.create(proxy)],
      // @ts-expect-error
      ["refunds.check", () => pagamoz.refunds.check(proxy)],
    ])("%s rejects the promise instead of throwing", async (_, call) => {
      // Calling outside the promise chain, so a synchronous throw fails the test.
      const attempt = call();
      await expect(attempt).rejects.toBeInstanceOf(TypeError);
    });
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
