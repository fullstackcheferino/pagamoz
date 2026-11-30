import { randomBytes } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import type { ChargesClient, RefundsClient } from "@/app/pagamoz.layer";
import type { PagamozUsageErrorCode } from "@/shared/usage/core/pagamoz-usage-error.model";

// The contract every M-Pesa back end passes: the fake environment, the live code
// against a scripted M-Pesa, and the real sandbox. It drives pagamoz only through its
// public interface, as a project would, and asserts only on results and throws.
// Contract suites import the composition root's types by design (ADR-0003).

interface MpesaBackEnd {
  readonly name: string;
  /** A fresh pagamoz configured for M-Pesa. */
  readonly make: () => {
    readonly charges: ChargesClient<"mpesa">;
    readonly refunds?: RefundsClient<"mpesa">;
  };
  /** A number whose Charges are paid. */
  readonly paidPhone: string;
  /** Whether the special phone numbers choose outcomes. */
  readonly scenarios: boolean;
  /** Whether a known wallet-limit refusal exists to test. */
  readonly limitExceeded: boolean;
  /** Whether refunds are configured. */
  readonly refunds: boolean;
  /** How long a paid Charge may take, such as a human entering a PIN. */
  readonly chargeTimeoutMs: number;
  /** How long one test may take: a Charge, plus a check with all its retries. */
  readonly testTimeoutMs: number;
}

// References must be unique for the Provider, even across test runs against the sandbox.
const makeReference = (): string => `pz${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;

const mzn = (value: string) => ({ value, currency: "MZN" }) as const;

const scenarioPhone = (ending: string) => `84 123 ${ending}`;

export const describeMpesaContract = (backEnd: MpesaBackEnd): void => {
  describe(`M-Pesa contract: ${backEnd.name}`, { timeout: backEnd.testTimeoutMs }, () => {
    let pagamoz: ReturnType<MpesaBackEnd["make"]>;
    beforeAll(() => {
      pagamoz = backEnd.make();
    });

    const charge = (phone: string, reference = makeReference(), value = "500") =>
      pagamoz.charges.create({ provider: "mpesa", amount: mzn(value), reference, phone });

    const check = (reference: string) => pagamoz.charges.check({ provider: "mpesa", reference });

    describe("a paid Charge", () => {
      const reference = makeReference();
      let created: Awaited<ReturnType<typeof charge>>;
      beforeAll(async () => {
        created = await charge(backEnd.paidPhone, reference, "1");
      }, backEnd.chargeTimeoutMs);

      it("is paid and carries the Provider transaction ID", () => {
        expect(created).toMatchObject({ status: "paid", reference });
        expect(created.status === "paid" && created.transactionId.length > 0).toBe(true);
      });

      it("carries the Provider's original code", () => {
        expect(created.providerCode).toBe("INS-0");
      });

      it("is paid when checked by its Reference", async () => {
        expect(await check(reference)).toMatchObject({ status: "paid", reference });
      });

      it("gives the same answer when checked again", async () => {
        expect(await check(reference)).toMatchObject({ status: "paid", reference });
      });

      it("fails with duplicate_reference when its Reference is sent again", async () => {
        expect(await charge(backEnd.paidPhone, reference, "1")).toMatchObject({
          status: "failed",
          reason: "duplicate_reference",
          reference,
        });
      });
    });

    it("a Reference the Provider never received is not_found", async () => {
      const reference = makeReference();
      expect(await check(reference)).toMatchObject({ status: "not_found", reference });
    });

    it("a valid Charge is sent even when the host's objects inherit a status", async () => {
      const reference = makeReference();
      // Another library in the host process may have added it to Object.prototype.
      Object.defineProperty(Object.prototype, "status", {
        value: "failed",
        writable: true,
        configurable: true,
      });
      try {
        expect(await charge(backEnd.paidPhone, reference, "1")).toMatchObject({
          status: "paid",
          reference,
          providerCode: "INS-0",
        });
      } finally {
        Reflect.deleteProperty(Object.prototype, "status");
      }
      expect(await check(reference)).toMatchObject({ status: "paid", reference });
    });

    describe("a Charge to a number that can't be paid by M-Pesa", () => {
      it.each([
        ["too short", "84 123"],
        ["not a mobile number", "21 123 4567"],
        ["on another Provider", "86 123 4567"],
      ])(
        "fails with invalid_phone when the number is %s, without reaching the Provider",
        async (_, phone) => {
          const reference = makeReference();
          expect(await charge(phone, reference)).toMatchObject({
            status: "failed",
            reason: "invalid_phone",
            reference,
          });
          expect(await check(reference)).toMatchObject({ status: "not_found" });
        },
      );
    });

    describe("programmer mistakes throw before anything is sent", () => {
      const expectMistake = async (
        code: PagamozUsageErrorCode,
        attempt: (reference: string) => Promise<unknown>,
      ) => {
        const reference = makeReference();
        await expect(attempt(reference)).rejects.toMatchObject({ name: "PagamozUsageError", code });
        expect(await check(reference)).toMatchObject({ status: "not_found" });
      };

      it.each([
        ["zero", "0"],
        ["negative", "-5"],
        ["written with a comma", "500,00"],
        ["more precise than centavos", "1.234"],
        ["not a number", "abc"],
        ["empty", ""],
      ])("an amount that is %s", async (_, value) => {
        await expectMistake("invalid_amount", (reference) => charge(backEnd.paidPhone, reference, value));
      });

      it("a description longer than 20 characters", async () => {
        await expectMistake("invalid_description", (reference) =>
          pagamoz.charges.create({
            provider: "mpesa",
            amount: mzn("500"),
            reference,
            phone: backEnd.paidPhone,
            description: "Order 42 at the corner shop",
          }),
        );
      });

      it.each([
        ["contains a space", "order 42"],
        ["is longer than 20 characters", "order_0123456789_0123456789"],
        ["is empty", ""],
      ])("a Reference that %s", async (_, reference) => {
        const mistake = { name: "PagamozUsageError", code: "invalid_reference" };
        await expect(charge(backEnd.paidPhone, reference)).rejects.toMatchObject(mistake);
        await expect(check(reference)).rejects.toMatchObject(mistake);
      });
    });

    describe.runIf(backEnd.scenarios)("outcomes chosen by the Payer's number", () => {
      it("a Charge with a description is paid", async () => {
        const reference = makeReference();
        const created = await pagamoz.charges.create({
          provider: "mpesa",
          amount: mzn("500.50"),
          reference,
          phone: "+258 84 123 4567",
          description: "Order 42",
        });
        expect(created).toMatchObject({ status: "paid", reference });
      });

      it.each([
        ["insufficient_funds", "0001"],
        ["cancelled_by_payer", "0002"],
        ["rejected", "0005"],
        ["invalid_phone", "0006"],
      ])(
        "a Charge the Provider refuses fails with %s, and stays failed when checked",
        async (reason, ending) => {
          const reference = makeReference();
          expect(await charge(scenarioPhone(ending), reference)).toMatchObject({
            status: "failed",
            reason,
            reference,
          });
          expect(await check(reference)).toMatchObject({ status: "failed" });
        },
      );

      it.runIf(backEnd.limitExceeded)(
        "a Charge blocked by a wallet limit fails with limit_exceeded",
        async () => {
          expect(await charge(scenarioPhone("0003"))).toMatchObject({
            status: "failed",
            reason: "limit_exceeded",
          });
        },
      );

      it.each([
        ["unreachable", "0004"],
        ["overloaded", "0007"],
      ])(
        "a Charge while the Provider is %s fails with provider_unavailable, and was never received",
        async (_, ending) => {
          const reference = makeReference();
          expect(await charge(scenarioPhone(ending), reference)).toMatchObject({
            status: "failed",
            reason: "provider_unavailable",
          });
          expect(await check(reference)).toMatchObject({ status: "not_found" });
        },
      );

      it.each([
        ["the wait for the Payer's PIN runs out", "0010"],
        ["the connection drops after sending", "0011"],
        ["the Provider reports an internal error", "0012"],
      ])("a Charge is Pending when %s, and paid once checked", async (_, ending) => {
        const reference = makeReference();
        // Pending rather than duplicate_reference also shows the Charge was never sent twice.
        expect(await charge(scenarioPhone(ending), reference)).toMatchObject({
          status: "pending",
          reference,
        });
        expect(await check(reference)).toMatchObject({ status: "paid", reference });
      });

      it("a Charge whose status the Provider doesn't know stays Pending when checked", async () => {
        const reference = makeReference();
        expect(await charge(scenarioPhone("0013"), reference)).toMatchObject({ status: "pending" });
        expect(await check(reference)).toMatchObject({ status: "pending", reference });
      });

      it("a check survives a dropped connection", async () => {
        const reference = makeReference();
        expect(await charge(scenarioPhone("0020"), reference)).toMatchObject({ status: "paid" });
        expect(await check(reference)).toMatchObject({ status: "paid", reference });
      });

      it("a check that can't reach the Provider is Pending, never failed", async () => {
        const reference = makeReference();
        expect(await charge(scenarioPhone("0021"), reference)).toMatchObject({ status: "paid" });
        expect(await check(reference)).toMatchObject({ status: "pending", reference });
      });
    });

    describe.runIf(backEnd.refunds)("refunds", () => {
      const refunds = () => {
        if (pagamoz.refunds === undefined) throw new Error("This back end has no refunds configured.");
        return pagamoz.refunds;
      };

      const paidCharge = async (phone = scenarioPhone("4567"), value = "500") => {
        const created = await charge(phone, makeReference(), value);
        if (created.status !== "paid") throw new Error(`Expected a paid Charge, got ${created.status}.`);
        return created.transactionId;
      };

      const refund = (transactionId: string, reference = makeReference(), value?: string) =>
        refunds().create({
          provider: "mpesa",
          reference,
          transactionId,
          ...(value === undefined ? {} : { amount: mzn(value) }),
        });

      it("a full Refund is refunded, and found by its Reference", async () => {
        const reference = makeReference();
        expect(await refund(await paidCharge(), reference)).toMatchObject({ status: "refunded", reference });
        expect(await refunds().check({ provider: "mpesa", reference })).toMatchObject({
          status: "refunded",
          reference,
        });
      });

      it("a Charge refunded in full can't be refunded again", async () => {
        const transactionId = await paidCharge();
        await refund(transactionId);
        expect(await refund(transactionId)).toMatchObject({ status: "failed", reason: "rejected" });
      });

      it("partial Refunds are refunded up to the amount paid", async () => {
        const transactionId = await paidCharge(scenarioPhone("4567"), "500");
        expect(await refund(transactionId, makeReference(), "200")).toMatchObject({ status: "refunded" });
        expect(await refund(transactionId, makeReference(), "400")).toMatchObject({
          status: "failed",
          reason: "rejected",
        });
        expect(await refund(transactionId, makeReference(), "300.00")).toMatchObject({ status: "refunded" });
      });

      it("a Refund whose connection drops is Pending, and refunded once checked", async () => {
        const reference = makeReference();
        expect(await refund(await paidCharge(scenarioPhone("0030")), reference)).toMatchObject({
          status: "pending",
          reference,
        });
        expect(await refunds().check({ provider: "mpesa", reference })).toMatchObject({ status: "refunded" });
      });

      it("a Refund reusing a Reference fails with duplicate_reference", async () => {
        const reference = makeReference();
        await refund(await paidCharge(), reference, "100");
        expect(await refund(await paidCharge(), reference, "100")).toMatchObject({
          status: "failed",
          reason: "duplicate_reference",
        });
      });

      it("a Refund of a transaction the Provider doesn't know is rejected", async () => {
        expect(await refund("NOSUCHTXN")).toMatchObject({ status: "failed", reason: "rejected" });
      });

      it("a Refund Reference the Provider never received is not_found", async () => {
        const reference = makeReference();
        expect(await refunds().check({ provider: "mpesa", reference })).toMatchObject({
          status: "not_found",
          reference,
        });
      });

      it("a Refund with a malformed amount throws", async () => {
        await expect(refund(await paidCharge(), makeReference(), "1,50")).rejects.toMatchObject({
          name: "PagamozUsageError",
          code: "invalid_amount",
        });
      });
    });
  });
};
