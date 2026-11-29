import { Cause, type Effect, Exit, Layer, ManagedRuntime, Result } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import type { ChargeCheckRequest, ChargeRequest, ProviderName } from "@/payments/charges/core/charge.model";
import { liveCharges } from "@/payments/charges/core/charges.live";
import { Charges } from "@/payments/charges/core/charges.service";
import type { RefundCheckRequest, RefundRequest } from "@/payments/refunds/core/refund.model";
import { liveRefunds } from "@/payments/refunds/core/refunds.live";
import { Refunds } from "@/payments/refunds/core/refunds.service";
import * as MpesaConfig from "@/providers/mpesa/core/mpesa-config.model";
import { fakeMpesa } from "@/providers/mpesa/core/mpesa.fake";
import { liveMpesa } from "@/providers/mpesa/core/mpesa.live";
import type {
  ChargeChecked,
  ChargeCreated,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";
import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

// The composition root: the one place that chooses and wires implementations.
// The public Pagamoz class passes the real HTTP client; tests pass a scripted one.

/**
 * The real HTTP client. fetch follows redirects by default, and following a 307
 * or 308 sends a Charge's POST or a Refund's PUT a second time. So redirects are
 * never followed: the redirect itself comes back as the answer, which is Pending.
 */
export const liveHttpClient: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
);

/** One object per Provider. */
export interface PagamozConfig {
  readonly mpesa: MpesaConfig.MpesaConfig;
}

/** The Providers a configuration sets up. */
type ConfiguredProvider<C extends PagamozConfig> = Extract<keyof C, ProviderName>;

/** The Providers a configuration sets up with refund credentials. */
type RefundableProvider<C extends PagamozConfig> = {
  [P in ConfiguredProvider<C>]: C[P] extends { readonly refunds: object } ? P : never;
}[ConfiguredProvider<C>];

export interface ChargesClient<P extends ProviderName = ProviderName> {
  /** Takes money from a Payer. Save the Reference before calling this. */
  readonly create: (request: ChargeRequest<P>) => Promise<ChargeCreated>;
  /** Finds out what happened to a Charge, by its Reference. */
  readonly check: (request: ChargeCheckRequest<P>) => Promise<ChargeChecked>;
}

export interface RefundsClient<P extends ProviderName = ProviderName> {
  /** Returns all or part of a paid Charge. Save the Refund's Reference before calling this. */
  readonly create: (request: RefundRequest<P>) => Promise<RefundCreated>;
  /** Finds out what happened to a Refund, by its Reference. */
  readonly check: (request: RefundCheckRequest<P>) => Promise<RefundChecked>;
}

/** What a configured pagamoz offers: `refunds` exists only when refund credentials are configured. */
export type PagamozClient<C extends PagamozConfig = PagamozConfig> = {
  readonly charges: ChargesClient<ConfiguredProvider<C>>;
} & ([RefundableProvider<C>] extends [never]
  ? unknown
  : { readonly refunds: RefundsClient<RefundableProvider<C>> });

interface AnyPagamozClient {
  readonly charges: ChargesClient;
  readonly refunds?: RefundsClient;
}

const parseConfig = (config: unknown): MpesaConfig.MpesaSettings => {
  if (typeof config !== "object" || config === null || !("mpesa" in config)) {
    throw new PagamozUsageError(
      "invalid_config",
      "Configure at least one provider, such as { mpesa: { environment: ... } }.",
    );
  }
  const mpesa = MpesaConfig.parse(config.mpesa);
  if (Result.isFailure(mpesa)) throw mpesa.failure;
  return mpesa.success;
};

/** Builds pagamoz from its configuration. Throws a PagamozUsageError when the configuration is invalid. */
export const makePagamoz = (
  config: PagamozConfig,
  httpClient: Layer.Layer<HttpClient.HttpClient>,
): AnyPagamozClient => {
  const mpesa = parseConfig(config);
  const mpesaLayer =
    mpesa.environment === "fake" ? fakeMpesa(mpesa) : liveMpesa(mpesa).pipe(Layer.provide(httpClient));
  // One runtime per instance. Its layers are built once, so the fake's memory
  // lasts as long as the instance.
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(liveCharges, liveRefunds).pipe(Layer.provide(mpesaLayer)),
  );

  // Effects run only here, at the edge of each public method. Results never fail;
  // a programmer mistake rejects the promise with the PagamozUsageError itself.
  const run = async <A>(effect: Effect.Effect<A, never, Charges | Refunds>): Promise<A> => {
    const exit = await runtime.runPromiseExit(effect);
    if (Exit.isSuccess(exit)) return exit.value;
    throw Cause.squash(exit.cause);
  };

  const charges: ChargesClient = {
    create: (request) => run(Charges.use((service) => service.create(request))),
    check: (request) => run(Charges.use((service) => service.check(request))),
  };
  const refunds: RefundsClient = {
    create: (request) => run(Refunds.use((service) => service.create(request))),
    check: (request) => run(Refunds.use((service) => service.check(request))),
  };
  return mpesa.refunds === undefined ? { charges } : { charges, refunds };
};
