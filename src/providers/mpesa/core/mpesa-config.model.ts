import { constants, createPublicKey, publicEncrypt } from "node:crypto";

import { Result, Schema } from "effect";

import { PagamozUsageError } from "@/shared/usage/core/pagamoz-usage-error.model";

// How a project configures M-Pesa, checked once when pagamoz is created so a
// missing or malformed credential fails at startup instead of at a checkout.

const apiKeyLength = 32;

// Its own message, so a malformed API key never appears in the error.
const looksLikeApiKey = Schema.makeFilter<string>((apiKey) =>
  /^[A-Za-z0-9]+$/.test(apiKey) && apiKey.length === apiKeyLength
    ? true
    : `apiKey must be the ${apiKeyLength}-character API key from the M-Pesa portal`,
);

// The bearer token is the API key RSA-encrypted with PKCS#1 v1.5, so the key must
// be an RSA key that can encrypt one. Trying it here means a key of the wrong
// type or size fails at startup instead of at the first checkout.
const encryptsApiKey = Schema.makeFilter<string>((publicKey) => {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "rsa") return "publicKey must be an RSA key";
    publicEncrypt({ key, padding: constants.RSA_PKCS1_PADDING }, Buffer.alloc(apiKeyLength));
    return true;
  } catch {
    return "publicKey must be the Base64 RSA public key from the M-Pesa portal";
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
  /** How long to wait for the Payer to confirm, by entering their PIN. Defaults to 120 000 ms. */
  readonly confirmationTimeoutMs?: number;
  /** Reversal credentials. Refunds exist only when these are configured. */
  readonly refunds?: MpesaRefundCredentials;
}

/** An in-memory M-Pesa that needs no credentials and no network. */
export interface MpesaFakeConfig {
  readonly environment: "fake";
  readonly confirmationTimeoutMs?: number;
  /** Any values. They are accepted so the fake has the same shape as the real configuration. */
  readonly refunds?: MpesaRefundCredentials;
}

export type MpesaConfig = MpesaLiveConfig | MpesaFakeConfig;

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const LiveConfig = Schema.Struct({
  environment: Schema.Literals(["sandbox", "production"]),
  apiKey: Schema.String.check(looksLikeApiKey),
  publicKey: Schema.String.check(encryptsApiKey),
  serviceProviderCode: Schema.String.check(Schema.isPattern(/^\d{5,6}$/)),
  confirmationTimeoutMs: Schema.optionalKey(PositiveInt),
  refunds: Schema.optionalKey(
    Schema.Struct({ securityCredential: Schema.NonEmptyString, initiatorIdentifier: Schema.NonEmptyString }),
  ),
});

const FakeConfig = Schema.Struct({
  environment: Schema.Literal("fake"),
  confirmationTimeoutMs: Schema.optionalKey(PositiveInt),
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
  readonly confirmationTimeoutMs: number;
  readonly refunds: MpesaRefundCredentials | undefined;
}

export interface MpesaFakeSettings {
  readonly environment: "fake";
  readonly confirmationTimeoutMs: number;
  readonly refunds: MpesaRefundCredentials | undefined;
}

export type MpesaSettings = MpesaLiveSettings | MpesaFakeSettings;

// M-Pesa's server-side PIN window is unknown; community clients wait 90–120 s.
const defaultConfirmationTimeoutMs = 120_000;

const decode = Schema.decodeUnknownResult(MpesaConfigSchema);

/** Checks the configuration and fills in defaults. */
export const parse = (config: unknown): Result.Result<MpesaSettings, PagamozUsageError> => {
  const decoded = decode(config, { errors: "all" });
  if (Result.isFailure(decoded)) {
    return Result.fail(
      new PagamozUsageError("invalid_config", `Invalid M-Pesa configuration: ${decoded.failure.message}`),
    );
  }
  const valid = decoded.success;
  const confirmationTimeoutMs = valid.confirmationTimeoutMs ?? defaultConfirmationTimeoutMs;
  const refunds = valid.refunds;
  if (valid.environment === "fake") {
    return Result.succeed({ environment: "fake", confirmationTimeoutMs, refunds });
  }
  return Result.succeed({
    environment: valid.environment,
    apiKey: valid.apiKey,
    publicKey: valid.publicKey,
    serviceProviderCode: valid.serviceProviderCode,
    confirmationTimeoutMs,
    refunds,
  });
};
