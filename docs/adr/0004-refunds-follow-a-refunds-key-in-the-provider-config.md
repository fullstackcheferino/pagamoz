# Refunds follow a `refunds` key in the provider config

A **Provider** can make **Refunds** only when its config has a `refunds` key. The `RefundableProvider` type and the runtime check in the composition root both apply this rule, and `pagamoz.refunds` exists only when at least one configured Provider has the key. The rule comes from M-Pesa, where Vodacom issues reversal credentials separately from the API key and many merchants don't have them. It also fits e-Mola, which has no known refund operation and so would have no `refunds` key. We kept one shared rule because it is right for every Provider we know of and keeps the types simple.

## Considered Options

- **Each Provider says whether it can refund, in its types and at runtime:** deferred. This is correct for any Provider, but it needs a type-level entry per Provider and a shared "provider entry" type that would have only one user today. Revisit when a Provider can refund without extra credentials (an aggregator such as PaySuite, for example), because callers would then have to write an empty `refunds: {}` to turn refunds on.
- **`pagamoz.refunds` always exists, and a missing credential fails at runtime:** rejected. TypeScript would no longer stop a refund that can't succeed, and the README promises that it does.

## Consequences

The `refunds_not_configured` branches in `mpesa.live.ts` and `mpesa.fake.ts` can't be reached through `Pagamoz` while M-Pesa is the only Provider. They stay as the guard for JavaScript callers once a second Provider makes `pagamoz.refunds` exist without M-Pesa's credentials.
