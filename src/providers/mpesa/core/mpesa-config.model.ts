import { createPublicKey } from "node:crypto";

import { Result, Schema } from "effect";

import { UsageError } from "@/shared/usage/core/usage-error.model";

// How a project configures M-Pesa, checked once when pagamoz is created so a
// missing or malformed credential fails at startup instead of at a checkout.

const loadsAsPublicKey = Schema.makeFilter<string>((publicKey) => {
  try {
    createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    return true;
  } catch {
    return "publicKey must be the Base64 public key from the M-Pesa portal";
  }
});

export interface MpesaRefundCredentials {
  /** The security credential Vodacom issues for reversals. */
  readonly securityCredential: string;
  /** The initiator identifier Vodacom issues for reversals. */
  readonly initiatorIdentifier: string;
}

/** Real M-Pesa, in its sandbox or in production. */
export interface MpesaLiveConfig {
  readonly environment: "sandbox" | "production";
  /** The 32-character API key from the M-Pesa portal. */
  readonly apiKey: string;
  /** The Base64 public key from the M-Pesa portal. */
  readonly publicKey: string;
  /** The merchant short code, such as 171717 in the sandbox. */
  readonly serviceProviderCode: string;
  /** The `Origin` header. Defaults to `developer.mpesa.vm.co.mz`. */
  readonly origin?: string;
  /** How long to wait for the Payer to enter their PIN. Defaults to 120 000 ms. */
  readonly payerTimeoutMs?: number;
  /** Reversal credentials. Refunds exist only when these are configured. */
  readonly refunds?: MpesaRefundCredentials;
}

/** An in-memory M-Pesa that needs no credentials and no network. */
export interface MpesaFakeConfig {
  readonly environment: "fake";
  readonly payerTimeoutMs?: number;
  /** Any values. They are accepted so the fake has the same shape as the real configuration. */
  readonly refunds?: MpesaRefundCredentials;
}

export type MpesaConfig = MpesaLiveConfig | MpesaFakeConfig;

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const LiveConfig = Schema.Struct({
  environment: Schema.Literals(["sandbox", "production"]),
  apiKey: Schema.NonEmptyString,
  publicKey: Schema.NonEmptyString.check(loadsAsPublicKey),
  serviceProviderCode: Schema.String.check(Schema.isPattern(/^\d{5,6}$/)),
  origin: Schema.optionalKey(Schema.NonEmptyString),
  payerTimeoutMs: Schema.optionalKey(PositiveInt),
  refunds: Schema.optionalKey(
    Schema.Struct({ securityCredential: Schema.NonEmptyString, initiatorIdentifier: Schema.NonEmptyString }),
  ),
});

const FakeConfig = Schema.Struct({
  environment: Schema.Literal("fake"),
  payerTimeoutMs: Schema.optionalKey(PositiveInt),
  refunds: Schema.optionalKey(
    Schema.Struct({ securityCredential: Schema.String, initiatorIdentifier: Schema.String }),
  ),
});

// Typed against the public interfaces, so the two can't drift apart.
const MpesaConfigSchema: Schema.Codec<MpesaConfig> = Schema.Union([LiveConfig, FakeConfig]);

export interface MpesaLiveSettings {
  readonly environment: "sandbox" | "production";
  readonly apiKey: string;
  readonly publicKey: string;
  readonly serviceProviderCode: string;
  readonly origin: string;
  readonly payerTimeoutMs: number;
  readonly refunds: MpesaRefundCredentials | undefined;
}

export interface MpesaFakeSettings {
  readonly environment: "fake";
  readonly payerTimeoutMs: number;
  readonly refunds: MpesaRefundCredentials | undefined;
}

export type MpesaSettings = MpesaLiveSettings | MpesaFakeSettings;

const defaultOrigin = "developer.mpesa.vm.co.mz";

// M-Pesa's server-side PIN window is unknown; community clients wait 90–120 s.
const defaultPayerTimeoutMs = 120_000;

const decode = Schema.decodeUnknownResult(MpesaConfigSchema);

/** Checks the configuration and fills in defaults. Throws a UsageError when it is invalid. */
export const parse = (config: unknown): MpesaSettings => {
  const decoded = decode(config, { errors: "all" });
  if (Result.isFailure(decoded)) {
    throw new UsageError(`Invalid M-Pesa configuration: ${decoded.failure.message}`);
  }
  const valid = decoded.success;
  const payerTimeoutMs = valid.payerTimeoutMs ?? defaultPayerTimeoutMs;
  const refunds = valid.refunds;
  if (valid.environment === "fake") {
    return { environment: "fake", payerTimeoutMs, refunds };
  }
  return {
    environment: valid.environment,
    apiKey: valid.apiKey,
    publicKey: valid.publicKey,
    serviceProviderCode: valid.serviceProviderCode,
    origin: valid.origin ?? defaultOrigin,
    payerTimeoutMs,
    refunds,
  };
};
