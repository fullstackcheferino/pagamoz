import { existsSync } from "node:fs";

import { describe, it } from "vitest";

import { Pagamoz } from "@/app/pagamoz.main";
import { describeMpesaContract } from "@/providers/mpesa/core/mpesa.contract";

// The real M-Pesa sandbox. It runs only with `pnpm test:sandbox` and a `.env.sandbox`
// (see scripts/setup-mpesa-sandbox.sh). A paid Charge needs a human to confirm the PIN
// on MPESA_TEST_PHONE, so this covers what the sandbox can do: paid, check by
// Reference, not_found and duplicate_reference.

const envFile = ".env.sandbox";
const enabled = process.env.PAGAMOZ_SANDBOX === "1" && existsSync(envFile);
if (enabled) process.loadEnvFile(envFile);

const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`Missing ${name} in ${envFile}.`);
  return value;
};

if (enabled) {
  describeMpesaContract({
    name: "the real M-Pesa sandbox",
    make: () =>
      new Pagamoz({
        mpesa: {
          environment: "sandbox",
          apiKey: env("MPESA_API_KEY"),
          publicKey: env("MPESA_PUBLIC_KEY"),
          serviceProviderCode: env("MPESA_SERVICE_PROVIDER_CODE"),
          confirmationTimeoutMs: 180_000,
        },
      }),
    paidPhone: env("MPESA_TEST_PHONE"),
    scenarios: false,
    limitExceeded: false,
    refunds: false,
    chargeTimeoutMs: 200_000,
    // Covers the 180 s confirmation wait plus a check: four attempts of up to 20 s
    // each, with backoff between them (mpesa.live.ts).
    testTimeoutMs: 300_000,
  });
} else {
  describe.skip("M-Pesa contract: the real M-Pesa sandbox", () => {
    it("runs with `pnpm test:sandbox` and a .env.sandbox", () => {});
  });
}
