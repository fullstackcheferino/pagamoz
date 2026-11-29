# pagamoz

Take and return money through Mozambican mobile money with one small vocabulary that doesn't depend on any provider. You make **Charges** and **Refunds**, each identified by your own **Reference**, and you ask what happened to them. Outcomes come back as plain values, so the compiler makes sure you handle each one.

Version 1 supports **M-Pesa** (sandbox and production) and a **`"fake"`** environment for tests. The vocabulary is defined in [GLOSSARY.md](GLOSSARY.md).

> **Server only.** pagamoz holds your API key and reversal credentials. Never run it in a browser or ship it to one.

## Contents

- [Setup](#setup)
- [Charging](#charging)
- [Outcomes](#outcomes)
- [Checking: settling a Pending Charge](#checking-settling-a-pending-charge)
- [Refunds](#refunds)
- [Phone numbers](#phone-numbers)
- [Mistakes throw; outcomes don't](#mistakes-throw-outcomes-dont)
- [Testing your project with the fake](#testing-your-project-with-the-fake)
- [Developing pagamoz](#developing-pagamoz)

## Setup

Node 20 or later. Create pagamoz once, with an object per Provider, and share the instance:

```ts
import { Pagamoz } from "pagamoz";

const pagamoz = new Pagamoz({
  mpesa: {
    environment: "production", // or "sandbox", or "fake"
    apiKey: secrets.mpesaApiKey,
    publicKey: secrets.mpesaPublicKey,
    serviceProviderCode: "900000",
    // Optional:
    payerTimeoutMs: 120_000, // how long to wait for the Payer's PIN (default 2 minutes)
    origin: "developer.mpesa.vm.co.mz", // the Origin header (default shown)
    refunds: {
      securityCredential: secrets.mpesaSecurityCredential,
      initiatorIdentifier: secrets.mpesaInitiatorIdentifier,
    },
  },
});
```

- **pagamoz never reads environment variables.** Your project decides where secrets come from and passes them in.
- **The configuration is checked when pagamoz is created.** A missing API key, a public key that doesn't load or a malformed short code throws at startup, not at a customer's checkout.
- **Types follow the configuration.** You can only charge through Providers you configured, and `pagamoz.refunds` exists only when refund credentials are configured.
- **M-Pesa needs outbound access to ports 18352–18354** on `api.vm.co.mz` (or `api.sandbox.vm.co.mz`). Some hosts block ports other than 443.
- The production `Origin` value isn't published. The default is the value the sandbox expects; override it if Vodacom gives you another.

## Charging

**pagamoz stores nothing** ([ADR-0002](docs/adr/0002-pagamoz-stores-nothing.md)). The Provider holds the record, and your Reference is how you find it again. So always follow this order:

1. **Save the Reference with your order first.**
2. Then create the Charge.
3. Save the outcome, and the Provider transaction ID when it is paid.

If your server stops between steps 1 and 3, the saved Reference lets you check what happened.

```ts
const outcome = await pagamoz.charges.create({
  provider: "mpesa",
  amount: { value: "500.00", currency: "MZN" },
  reference: order.reference, // 1–20 letters, digits or underscores, unique for M-Pesa
  phone: form.phone, // any common format
  description: "Order 42", // optional, up to 20 characters, shown on the Payer's phone; defaults to the Reference
});
```

- Amounts are written as people read them: `"500"` or `"500.00"`. The currency is always required, and M-Pesa takes only `MZN`.
- The Payer gets a PIN prompt. `create` waits for the answer, up to `payerTimeoutMs`.
- A Charge is **never retried** automatically, so a lost reply can't become a second Charge.

## Outcomes

Every outcome is a value with a `status`. Each carries your `reference`, plus the Provider's original `providerCode` and `providerMessage` for your logs. pagamoz logs nothing itself.

| Method | Statuses |
| --- | --- |
| `charges.create` | `paid`, `failed`, `pending` |
| `charges.check` | `paid`, `failed`, `pending`, `not_found` |
| `refunds.create` | `refunded`, `failed`, `pending` |
| `refunds.check` | `refunded`, `failed`, `pending`, `not_found` |

```ts
switch (outcome.status) {
  case "paid":
    await orders.markPaid(order.id, outcome.transactionId);
    break;
  case "failed":
    showFailure(outcome.reason);
    break;
  case "pending":
    await orders.markPending(order.id); // settle it later with charges.check
    break;
}
```

- **`paid`**: the money was taken. `transactionId` is the Provider transaction ID. Store it, because a Refund needs it.
- **`pending`**: the outcome isn't known yet. **Never tell the Payer it failed.** Check it later with the same Reference. pagamoz says Pending whenever it can't be sure: the wait for the PIN ran out, the connection dropped, the Provider gave a vague answer, or your server restarted mid-charge.
- **`failed`**: nothing happened, and `reason` says what to do next:

| Failure reason | What it means and what to do |
| --- | --- |
| `insufficient_funds` | The Payer doesn't have enough money. Ask them to top up. |
| `cancelled_by_payer` | The Payer declined, entered a wrong PIN or didn't answer in time. Offer to try again. |
| `invalid_phone` | The number can't be valid, or isn't on that Provider. Ask the Payer to re-enter it. |
| `duplicate_reference` | The Provider already has this Reference. **If you sent it before, check it**: it may well be paid. If you didn't, your app reused a Reference by mistake. |
| `limit_exceeded` | A wallet limit blocks the payment. Explain it to the Payer. |
| `provider_unavailable` | The Provider is down and nothing was charged. Ask the Payer to try later. |
| `rejected` | Anything else the Provider refused. See `providerCode`. |

pagamoz never checks on its own after `duplicate_reference`. A reused Reference can be a retry of a Charge that was paid, or a bug that reused another order's Reference, and only your app can tell which.

## Checking: settling a Pending Charge

```ts
const checked = await pagamoz.charges.check({ provider: "mpesa", reference: order.reference });
```

- `paid`, `failed` or `pending` mean the same as above.
- `not_found` means the Provider never received that Reference, so it is safe to charge again with the same Reference.
- A check retries briefly on network errors. If it still can't reach the Provider, the answer is `pending`, never `failed`.
- M-Pesa's status lookup isn't known to return the transaction ID, so a `paid` from `check` may have no `transactionId`. If a Charge that went Pending needs a Refund later, get its transaction ID from the M-Pesa back office.

Because pagamoz stores nothing, re-checking Pending Charges is your app's job, for example in a scheduled job that checks every order still marked pending.

## Refunds

Refunds need `refunds` credentials in the configuration. Every Refund has **its own Reference**, so it is protected against happening twice in the same way. Save it first, as with a Charge.

```ts
const refunded = await pagamoz.refunds.create({
  provider: "mpesa",
  reference: refund.reference,
  transactionId: order.transactionId, // the paid Charge's Provider transaction ID
  amount: { value: "200.00", currency: "MZN" }, // optional; the whole Charge by default
});

const checked = await pagamoz.refunds.check({ provider: "mpesa", reference: refund.reference });
```

`refunds.create` returns `refunded`, `failed` or `pending`, and `refunds.check` adds `not_found`, with the same meanings as for Charges.

## Phone numbers

pagamoz accepts numbers in any common format, such as `84 123 4567`, `+258 84 123 4567`, `00258841234567` or `0841234567`. Use `Phone.parse` to validate a checkout form as the Payer types:

```ts
import { Phone } from "pagamoz";

Phone.parse("+258 84 123 4567"); // "841234567"
Phone.parse("84 123"); // undefined
```

A number that can't be valid, or isn't on the chosen Provider (M-Pesa is 84 and 85), comes back as `failed` / `invalid_phone` without contacting the Provider.

## Mistakes throw; outcomes don't

`try`/`catch` is only for bugs. pagamoz throws an `Error` named `PagamozUsageError`, before anything is sent, for:

- an invalid configuration
- a malformed, zero, negative or over-precise amount, or one written with a comma
- a description longer than 20 characters
- a Reference with characters or a length the Provider rejects

## Testing your project with the fake

`environment: "fake"` needs no credentials and no network. It remembers Charges and Refunds for the lifetime of the instance, so `check`, `duplicate_reference`, `not_found` and Refunds of earlier Charges all behave as they do on M-Pesa. Give it `refunds` (any values) to enable refunds, exactly as in production.

The last four digits of an 84 or 85 number choose the outcome. Any other number is paid.

| Number ends in | `charges.create` | `charges.check` afterwards |
| --- | --- | --- |
| `0001` | `failed` / `insufficient_funds` | `failed` |
| `0002` | `failed` / `cancelled_by_payer` | `failed` |
| `0003` | `failed` / `limit_exceeded` | `failed` |
| `0004` | `failed` / `provider_unavailable` (unreachable) | `not_found` |
| `0005` | `failed` / `rejected` | `failed` |
| `0006` | `failed` / `invalid_phone` (not registered) | `failed` |
| `0007` | `failed` / `provider_unavailable` (overloaded) | `not_found` |
| `0010` | `pending`: the wait for the PIN ran out | `paid` |
| `0011` | `pending`: the connection dropped | `paid` |
| `0012` | `pending`: the Provider reported an internal error | `paid` |
| `0013` | `pending`: the Provider doesn't know the status | `pending` |
| `0020` | `paid` | `paid` |
| `0021` | `paid` | `pending` (the check can't reach the Provider) |
| `0030` | `paid`; Refunds of it come back `pending` | `refunds.check` → `refunded` |

For example, `84 123 0001` is always short of money.

## Developing pagamoz

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test        # offline: the contract against the fake and against a scripted M-Pesa
pnpm build
```

`pnpm test` runs one contract suite against two back ends: the fake environment, and the live M-Pesa code with Effect's HTTP client replaced by a scripted M-Pesa. The scripted M-Pesa replays the sandbox's recorded responses (research §6.9) and the documented ones that can't be triggered on demand.

`pnpm test:sandbox` runs the same contract against the real M-Pesa sandbox. It needs a `.env.sandbox` (create one with `scripts/setup-mpesa-sandbox.sh`), and a human to confirm the PIN prompt on `MPESA_TEST_PHONE`. It covers what the sandbox can do: paid, check by Reference, `not_found` and `duplicate_reference`.

Design decisions are in [docs/adr](docs/adr), and provider research is in [docs/research](docs/research/mozambique-mobile-money-apis.md).
