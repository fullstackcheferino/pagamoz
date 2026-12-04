# pagamoz

Accept and refund payments in Mozambique with one simple API. M-Pesa is supported today, with more providers on the way.

```sh
npm install pagamoz
```

pagamoz needs Node 20 or later.

> **Server only.** pagamoz holds your API key and refund credentials. Never run it in a browser or ship it to one.

## Contents

- [Quick start](#quick-start)
- [Errors](#errors)
- [Charges](#charges)
- [Refunds](#refunds)
- [Phone numbers](#phone-numbers)
- [Testing with the fake](#testing-with-the-fake)
- [Providers](#providers)
  - [M-Pesa](#m-pesa)
- [Developing pagamoz](#developing-pagamoz)

## Quick start

Create pagamoz once, with an object for each provider you use, and share the instance:

```ts
import { Pagamoz } from "pagamoz";

const pagamoz = new Pagamoz({
  mpesa: {
    environment: "production", // or "sandbox", or "fake" for tests
    apiKey: secrets.mpesaApiKey,
    publicKey: secrets.mpesaPublicKey,
    serviceProviderCode: "900000",
  },
});
```

pagamoz never reads environment variables. Your app decides where secrets come from and passes them in. See [M-Pesa](#m-pesa) for what each value is and where to get it.

Charge a customer, then handle the result:

```ts
const charge = await pagamoz.charges.create({
  provider: "mpesa",
  amount: { value: "500.00", currency: "MZN" },
  reference: order.reference, // your own ID for this charge; save it first
  phone: form.phone,
});

if (charge.status === "paid") {
  // Done. Save charge.transactionId; you need it for refunds.
} else if (charge.status === "pending") {
  // Not decided yet. Never tell the customer it failed; check again later.
} else {
  // Failed. charge.reason says why and what to do next.
}
```

That is the whole pattern. Refunds work the same way: create one, handle the result, and check it later if it is pending.

## Errors

There is one rule:

- **Results are returned, never thrown.** `paid`, `pending`, `failed` and `not_found` are normal results, so you need no `try`/`catch` for them. A failed payment, a dropped connection or a provider that is down all come back as a result.
- **Programming mistakes throw a `PagamozUsageError`.** A bad configuration makes `new Pagamoz(...)` throw straight away, so you find out at startup and not at a customer's checkout. A bad amount, reference or description makes the method's promise reject before anything is sent to the provider.

These are the mistakes, with the `code` each one has:

| `code` | Thrown when |
| --- | --- |
| `invalid_config` | The configuration is invalid: a missing API key, a public key that doesn't load, a malformed short code, an unknown environment, a timeout that isn't a positive whole number of milliseconds, incomplete refund credentials, or no provider at all. Thrown by `new Pagamoz(...)`. |
| `invalid_amount` | The amount is malformed, zero, negative, has more decimals than the currency allows, is written with a comma or thousands separator, or is in a currency the provider doesn't take. |
| `invalid_reference` | The reference has characters or a length the provider rejects. |
| `invalid_description` | The description is empty or longer than the provider allows. |
| `invalid_transaction_id` | A refund has an empty `transactionId`. |
| `unknown_provider` | The request names a provider that isn't configured. TypeScript already prevents this. |
| `refunds_not_configured` | A refund was asked for without refund credentials. TypeScript already prevents this. |

```ts
import { PagamozUsageError } from "pagamoz";

try {
  await pagamoz.charges.create(request);
} catch (error) {
  if (error instanceof PagamozUsageError && error.code === "invalid_amount") {
    // A bug in how your app builds amounts.
  }
  throw error;
}
```

The message says exactly what is wrong. It never contains your API key.

A phone number is the exception: it is typed by the customer, not by you, so a bad one comes back as a `failed` result with the reason `invalid_phone` rather than throwing.

## Charges

### Creating a charge

pagamoz stores nothing. The provider holds the record of each charge, and your reference is how you find it again. So always follow this order:

1. Save the reference with your order.
2. Create the charge.
3. Save the result, and the `transactionId` when it is paid.

If your server stops between steps 1 and 3, the saved reference still lets you find out what happened.

```ts
const charge = await pagamoz.charges.create({
  provider: "mpesa",
  amount: { value: "500.00", currency: "MZN" },
  reference: order.reference,
  phone: form.phone, // any common format
  description: "Order 42", // optional, shown on the customer's phone; defaults to the reference
});
```

- **Amounts are written as people read them**, as a string: `"500"` or `"500.00"`. The currency is always required. pagamoz never uses floating point, so an amount can't be rounded.
- **The customer confirms on their phone**, for M-Pesa by entering their PIN. `create` waits for that, up to `confirmationTimeoutMs` (2 minutes by default).
- **A charge is never retried.** If a reply is lost, pagamoz reports `pending` instead of sending again, so a customer can't be charged twice.

### The result

The result is `paid`, `pending` or `failed`. Every result also has your `reference`, plus the provider's own `providerCode` and `providerMessage` for your logs. pagamoz logs nothing itself.

- **`paid`**: the money was taken. `transactionId` is the provider's ID for the payment. Save it, because a refund needs it.
- **`pending`**: pagamoz doesn't know yet. **Never tell the customer it failed**: they may well have paid. pagamoz says `pending` whenever it can't be sure, for example when the wait for confirmation ran out, the connection dropped, or the provider gave an unclear answer. Check it later (see below).
- **`failed`**: nothing was taken, and `reason` says what to do next:

| `reason` | What it means and what to do |
| --- | --- |
| `insufficient_funds` | The customer doesn't have enough money. Ask them to top up. |
| `cancelled_by_payer` | The customer declined, entered a wrong PIN or didn't answer in time. Offer to try again. |
| `invalid_phone` | The number can't be valid, or isn't on that provider. Ask the customer to re-enter it. |
| `duplicate_reference` | The provider already has this reference. If you sent it before, check it, because it may be paid. If you didn't, your app reused a reference by mistake. |
| `limit_exceeded` | A wallet limit blocks the payment. Explain it to the customer. |
| `provider_unavailable` | The provider is down and nothing was charged. Ask the customer to try later. |
| `rejected` | Anything else the provider refused. `providerCode` says why. |

pagamoz never checks by itself after `duplicate_reference`. A reused reference can be a retry of a charge that was paid, or a bug that reused another order's reference, and only your app can tell which.

### Checking a pending charge

```ts
const charge = await pagamoz.charges.check({ provider: "mpesa", reference: order.reference });
```

`check` gives `paid`, `pending` or `failed`, meaning the same as above, or one more result:

- **`not_found`**: the provider never received that reference, so it is safe to charge again with the same reference.

A check retries briefly on network errors. If it still can't reach the provider, or the provider refuses the check itself, the result is `pending`, never `failed` or `not_found`.

Because pagamoz stores nothing, checking pending charges again is your app's job. A scheduled job that checks every order still marked pending works well.

A `paid` result from `check` may have no `transactionId`, depending on the provider. See the provider's section below.

## Refunds

A refund returns all or part of a paid charge. It follows the same pattern as a charge: save its reference, create it, handle the result, and check it later if it is pending.

Refunds need refund credentials in the configuration (see [M-Pesa](#m-pesa)). `pagamoz.refunds` exists only when they are configured, so TypeScript stops you from calling it otherwise.

Every refund has **its own reference**, different from the charge's, so a refund can't happen twice either.

```ts
const refund = await pagamoz.refunds.create({
  provider: "mpesa",
  reference: refundRecord.reference, // a new reference for this refund; save it first
  transactionId: order.transactionId, // the paid charge's transactionId
  amount: { value: "200.00", currency: "MZN" }, // optional; the whole charge by default
});

if (refund.status === "refunded") {
  // Done.
} else if (refund.status === "pending") {
  // Not decided yet. Check again later.
} else {
  // Failed. refund.reason says why.
}
```

The result is `refunded`, `pending` or `failed`, with the same meanings and reasons as for charges. Check a pending refund by its reference, which can also give `not_found`:

```ts
const refund = await pagamoz.refunds.check({ provider: "mpesa", reference: refundRecord.reference });
```

## Phone numbers

pagamoz accepts numbers in any common format, such as `84 123 4567`, `+258 84 123 4567`, `00258841234567` or `0841234567`. Use `Phone.parse` to check a checkout form as the customer types:

```ts
import { Phone } from "pagamoz";

Phone.parse("+258 84 123 4567"); // "841234567"
Phone.parse("84 123"); // undefined
```

A number that can't be valid, or isn't on the chosen provider, comes back from `charges.create` as `failed` with the reason `invalid_phone`, without contacting the provider.

## Testing with the fake

Set `environment: "fake"` to test your app. It needs no credentials and no network:

```ts
const pagamoz = new Pagamoz({ mpesa: { environment: "fake" } });
```

The fake remembers charges and refunds for the lifetime of the instance, so `check`, `duplicate_reference`, `not_found` and refunds of earlier charges all behave as they do on M-Pesa. To enable refunds, give it `refunds` credentials with any values, exactly as in production.

The last four digits of an 84 or 85 number choose the result, so you can test every branch of your checkout. Any other number is paid.

| Number ends in | `charges.create` | `charges.check` afterwards |
| --- | --- | --- |
| `0001` | `failed` / `insufficient_funds` | `failed` |
| `0002` | `failed` / `cancelled_by_payer` | `failed` |
| `0003` | `failed` / `limit_exceeded` | `failed` |
| `0004` | `failed` / `provider_unavailable` (unreachable) | `not_found` |
| `0005` | `failed` / `rejected` | `failed` |
| `0006` | `failed` / `invalid_phone` (not registered) | `failed` |
| `0007` | `failed` / `provider_unavailable` (overloaded) | `not_found` |
| `0010` | `pending`: the wait for confirmation ran out | `paid` |
| `0011` | `pending`: the connection dropped | `paid` |
| `0012` | `pending`: the provider reported an internal error | `paid` |
| `0013` | `pending`: the provider doesn't know the status | `pending` |
| `0020` | `paid` | `paid` |
| `0021` | `paid` | `pending` (the check can't reach the provider) |
| `0030` | `paid`; refunds of it come back `pending` | `refunds.check` → `refunded` |

For example, `84 123 0001` is always short of money.

## Providers

Everything above works the same for every provider. This section covers what is specific to each one.

### M-Pesa

Vodacom M-Pesa, in its sandbox or in production. Use `provider: "mpesa"` in requests.

#### Configuration

```ts
const pagamoz = new Pagamoz({
  mpesa: {
    environment: "production", // or "sandbox", or "fake"
    apiKey: secrets.mpesaApiKey,
    publicKey: secrets.mpesaPublicKey,
    serviceProviderCode: "900000",
    // Optional:
    confirmationTimeoutMs: 120_000, // how long to wait for the customer's PIN (default 2 minutes)
    refunds: {
      securityCredential: secrets.mpesaSecurityCredential,
      initiatorIdentifier: secrets.mpesaInitiatorIdentifier,
    },
  },
});
```

| Option | What it is and where to get it |
| --- | --- |
| `apiKey` | The 32-character API key, in Account Profile on the [M-Pesa developer portal](https://developer.mpesa.vm.co.mz/). |
| `publicKey` | The Base64 public key, on the same page. |
| `serviceProviderCode` | Your M-Pesa business short code, 5 or 6 digits. The sandbox uses `171717`. |
| `refunds.securityCredential`, `refunds.initiatorIdentifier` | Refund (reversal) credentials. Vodacom issues them separately from the API key. Needed only for refunds. |
| `confirmationTimeoutMs` | How long `create` waits for the customer to enter their PIN. Optional. |

Sandbox credentials are self-service on the developer portal. Production credentials are issued by Vodacom after you sign a contract and open an M-Pesa business account; start from the portal's "Go Live!" button.

#### Network

M-Pesa serves each operation on its own port: **18352** for charges, **18353** for checks and **18354** for refunds, on `api.vm.co.mz` (or `api.sandbox.vm.co.mz`). Your server needs outbound access to those ports, and some hosts block every port except 443.

#### Limits

- **Currency:** MZN only.
- **Phone numbers:** Vodacom numbers, which start with 84 or 85. Any other number is `failed` / `invalid_phone`.
- **References:** 1 to 20 letters, digits or underscores, and never reused. M-Pesa remembers every reference it has received and answers a repeat with `duplicate_reference`.
- **Descriptions:** 1 to 20 characters. Shown on the customer's phone.

#### How M-Pesa's codes map to results

The original code is always in `providerCode`, so you can match it against this table in your logs.

| M-Pesa answer | Result |
| --- | --- |
| `INS-0` | `paid` (or `refunded`) |
| `INS-1` (internal error), `INS-9` (request timeout), `INS-23` (unknown status), any code not listed here, any answer on a redirect or HTTP 421 (misdirected), or no answer at all | `pending` |
| `INS-5` | `failed` / `cancelled_by_payer` |
| `INS-10` | `failed` / `duplicate_reference` |
| `INS-16`, or a connection that never opened | `failed` / `provider_unavailable` |
| `INS-2006` | `failed` / `insufficient_funds` |
| `INS-2051`, `INS-996` | `failed` / `invalid_phone` |
| Every other documented code, such as `INS-2` (invalid API key), `INS-13` (invalid short code) or `INS-18` (invalid transaction ID) | `failed` / `rejected` |

When you check a charge or refund:

| M-Pesa answer | Result |
| --- | --- |
| `INS-20` with the message "Missing Reference" | `not_found` |
| `INS-0` with status `Completed` | `paid` (or `refunded`) |
| `INS-0` with status `Cancelled` or `Expired` | `failed` / `cancelled_by_payer` |
| `INS-0` with status `Failed` | `failed` / `rejected` |
| Anything else, including `INS-20` with any other message, any answer on a redirect or HTTP 421, or no answer | `pending` |

M-Pesa's code list isn't authoritative, so pagamoz treats anything it can't be sure of as `pending`. `INS-1` in particular is known to hide real failures such as insufficient funds. M-Pesa has no known code for a wallet limit, so it never gives `limit_exceeded` yet.

#### Quirks

- **`check` doesn't return a `transactionId`.** M-Pesa's status lookup isn't known to include it, so a `paid` result from `charges.check` usually has none. If a charge that went `pending` needs a refund later, find its transaction ID in the M-Pesa back office.
- **A success without a transaction ID is `pending`.** If M-Pesa says `INS-0` but leaves the transaction ID out, there would be nothing to refund, so pagamoz reports `pending` and you check it later.
- **The sandbox drops connections now and then.** That is why checks retry, and why an unclear answer is `pending`.

## Developing pagamoz

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test        # offline: the contract against the fake and against a scripted M-Pesa
pnpm build
```

`pnpm test` runs one contract suite against two back ends: the fake environment, and the live M-Pesa code with Effect's HTTP client replaced by a scripted M-Pesa. The scripted M-Pesa replays the sandbox's recorded responses and the documented ones that can't be triggered on demand.

`pnpm test:sandbox` runs the same contract against the real M-Pesa sandbox. It needs a `.env.sandbox`, which `scripts/setup-mpesa-sandbox.sh` creates, and a human to confirm the PIN prompt on `MPESA_TEST_PHONE`. It covers what the sandbox can do: paid, check by reference, `not_found` and `duplicate_reference`.

To release, bump `version` in `package.json` on a branch and merge it. Then, on an up-to-date `main`, run `bash scripts/publish.sh`. It walks you through npm login and two-factor authentication, runs the checks, shows what will ship, publishes, tags the release, and installs the published package to confirm it works.

Background reading:

- [Glossary](https://github.com/fullstackcheferino/pagamoz/blob/main/GLOSSARY.md): the words pagamoz uses for charges, refunds, references and their results.
- [Architecture decisions](https://github.com/fullstackcheferino/pagamoz/tree/main/docs/adr), such as [why pagamoz stores nothing](https://github.com/fullstackcheferino/pagamoz/blob/main/docs/adr/0002-pagamoz-stores-nothing.md).
- [Provider research](https://github.com/fullstackcheferino/pagamoz/blob/main/docs/research/mozambique-mobile-money-apis.md): how M-Pesa and e-Mola work, how sure we are of each fact, and the sandbox experiments.
- [Project conventions](https://github.com/fullstackcheferino/pagamoz/blob/main/docs/conventions.md).
