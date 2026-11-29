import { generateKeyPairSync } from "node:crypto";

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
});
