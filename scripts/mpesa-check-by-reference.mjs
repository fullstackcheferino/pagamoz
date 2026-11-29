// Throwaway sandbox experiment, not library code.
//
// Question: can M-Pesa's status lookup find a charge by *our* reference
// (input_ThirdPartyReference)? pagamoz's `charges.check({ reference })` relies
// on it to settle charges that timed out before we learned M-Pesa's own IDs.
//
// Run (Node 20.6+), with credentials in a git-ignored env file:
//   node --env-file=.env.sandbox scripts/mpesa-check-by-reference.mjs
// Repeat only the lookups for an earlier charge:
//   node --env-file=.env.sandbox scripts/mpesa-check-by-reference.mjs <reference> <transactionId>
//
// .env.sandbox:
//   MPESA_API_KEY=...
//   MPESA_PUBLIC_KEY=...                  (the Base64 blob from the portal)
//   MPESA_SERVICE_PROVIDER_CODE=171717
//   MPESA_TEST_PHONE=2588XXXXXXXX         (the number registered on your portal account)

import { constants, createPublicKey, publicEncrypt } from "node:crypto";

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. See the header of this file.`);
  return value;
};

const apiKey = env("MPESA_API_KEY");
const publicKey = env("MPESA_PUBLIC_KEY");
const serviceProviderCode = env("MPESA_SERVICE_PROVIDER_CODE");
const phone = env("MPESA_TEST_PHONE");

const host = "https://api.sandbox.vm.co.mz";

// Bearer token = API key, RSA-encrypted (PKCS#1 v1.5) with the portal's public key.
const token = publicEncrypt(
  {
    key: createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" }),
    padding: constants.RSA_PKCS1_PADDING,
  },
  Buffer.from(apiKey),
).toString("base64");

const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${token}`,
  Origin: "developer.mpesa.vm.co.mz",
};

// Alphanumeric and short: every SDK keeps references within ^\w+$ and 20 characters.
const runId = Date.now().toString(36);
const newReference = (tag) => `pz${tag}${runId}`.slice(0, 20);

const call = async (label, url, init, timeoutMs) => {
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    const result = { label, httpStatus: response.status, seconds: (Date.now() - startedAt) / 1000, body };
    console.log(JSON.stringify(result, null, 2));
    return result;
  } catch (error) {
    // fetch hides the real network failure (timeout, reset, TLS) in `cause`.
    const result = {
      label,
      error: String(error),
      cause: error?.cause ? `${error.cause.code ?? ""} ${error.cause.message ?? ""}`.trim() : undefined,
      seconds: (Date.now() - startedAt) / 1000,
    };
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
};

const charge = (label, thirdPartyReference) =>
  call(
    label,
    `${host}:18352/ipg/v1x/c2bPayment/singleStage/`,
    {
      method: "POST",
      body: JSON.stringify({
        input_TransactionReference: "PZTEST",
        input_CustomerMSISDN: phone,
        input_Amount: "1",
        input_ThirdPartyReference: thirdPartyReference,
        input_ServiceProviderCode: serviceProviderCode,
      }),
    },
    180_000,
  );

// Each lookup gets its own fresh ThirdPartyReference, in case M-Pesa treats a
// reused one as a duplicate request.
const check = (label, queryReference) => {
  const params = new URLSearchParams({
    input_ThirdPartyReference: newReference(`q${Math.random().toString(36).slice(2, 6)}`),
    input_QueryReference: queryReference,
    input_ServiceProviderCode: serviceProviderCode,
  });
  return call(label, `${host}:18353/ipg/v1x/queryTransactionStatus/?${params}`, { method: "GET" }, 30_000);
};

// Pass an earlier run's reference and transaction ID to skip the charge and
// only repeat the lookups:  node ... mpesa-check-by-reference.mjs <reference> <transactionId>
const [givenReference, givenTransactionId] = process.argv.slice(2);

let ourReference = givenReference;
let transactionId = givenTransactionId;
let conversationId;
if (givenReference) {
  console.log(`1. Skipping the charge; reusing reference ${givenReference}.`);
} else {
  console.log("1. Charging 1 MT. Confirm the PIN prompt on the test phone.");
  ourReference = newReference("c");
  const charged = await charge("charge", ourReference);
  transactionId = charged.body?.output_TransactionID;
  conversationId = charged.body?.output_ConversationID;
}

console.log("\n2. Looking the charge up by our reference (the question).");
await check("check by our reference", ourReference);

console.log("\n3. Controls: looking it up by M-Pesa's own IDs.");
if (transactionId) await check("check by transaction ID", transactionId);
if (conversationId) await check("check by conversation ID", conversationId);

console.log("\n4. Looking up a reference that was never used (what does not_found look like?).");
await check("check by unused reference", newReference("never"));

console.log("\n5. Charging again with the same reference (what does a duplicate look like?).");
console.log("   If a PIN prompt appears, cancel it.");
await charge("duplicate charge", ourReference);

console.log("\nDone. Paste the output above back into the chat. It contains no credentials.");
