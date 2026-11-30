import { Cause, Effect, Exit, Layer, ManagedRuntime, Result } from "effect";
import type { HttpClient } from "effect/http";

import type { ChargeCheckRequest, ChargeRequest } from "@/payments/charges/core/charge.model";
import type { RefundCheckRequest, RefundRequest } from "@/payments/refunds/core/refund.model";
import * as MpesaConfig from "@/providers/mpesa/core/mpesa-config.model";
import { fakeMpesa } from "@/providers/mpesa/core/mpesa.fake";
import { liveMpesa } from "@/providers/mpesa/core/mpesa.live";
import { Mpesa } from "@/providers/mpesa/core/mpesa.service";
import type {
  ChargeChecked,
  ChargeCreated,
  RefundChecked,
  RefundCreated,
} from "@/shared/outcomes/core/outcome.model";
import * as Provider from "@/shared/providers/core/provider.model";
import type { ProviderName } from "@/shared/providers/core/provider.model";
import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";
import * as Usage from "@/shared/usage/core/usage.model";

// The composition root: the one place that chooses and wires implementations.
// The public Pagamoz class passes the real HTTP client; tests pass a scripted one.

/** One object per Provider. */
export interface PagamozConfig {
  readonly mpesa: MpesaConfig.MpesaConfig;
}

/** The Providers a configuration sets up. */
type ConfiguredProvider<C extends PagamozConfig> = Extract<keyof C, ProviderName>;

/**
 * The Providers a configuration sets up with refund credentials. A `refunds` key
 * is the rule for every Provider; see ADR-0004 for when to change that.
 */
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

// One entry per Provider name, so adding a name to ProviderName doesn't compile
// until that Provider has an entry here.
const providers = { mpesa: Mpesa } satisfies Record<ProviderName, unknown>;

// Reads which Provider a request is for, once, before anything else looks at it.
// Requests come from JavaScript callers too, so the request itself is unchecked.
const findProvider = (request: unknown) =>
  Effect.map(Usage.getOrDie(Provider.parse(request)), (name) => providers[name]);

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
  const runtime = ManagedRuntime.make(mpesaLayer);

  // Effects run only here, at the edge of each public method. Results never fail;
  // a programmer mistake rejects the promise with the PagamozUsageError itself.
  const run = async <A>(effect: Effect.Effect<A, never, Mpesa>): Promise<A> => {
    const exit = await runtime.runPromiseExit(effect);
    if (Exit.isSuccess(exit)) return exit.value;
    throw Cause.squash(exit.cause);
  };

  const charges: ChargesClient = {
    create: (request) =>
      run(
        Effect.flatMap(findProvider(request), (provider) =>
          provider.use((service) => service.charge(request)),
        ),
      ),
    check: (request) =>
      run(
        Effect.flatMap(findProvider(request), (provider) =>
          provider.use((service) => service.checkCharge(request.reference)),
        ),
      ),
  };
  const refunds: RefundsClient = {
    create: (request) =>
      run(
        Effect.flatMap(findProvider(request), (provider) =>
          provider.use((service) => service.refund(request)),
        ),
      ),
    check: (request) =>
      run(
        Effect.flatMap(findProvider(request), (provider) =>
          provider.use((service) => service.checkRefund(request.reference)),
        ),
      ),
  };
  return mpesa.refunds === undefined ? { charges } : { charges, refunds };
};
