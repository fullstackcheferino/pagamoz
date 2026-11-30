import { Layer } from "effect";
import type { HttpClient } from "effect/http";

import type { MpesaSettings } from "@/providers/mpesa/core/mpesa-config.model";
import { fakeMpesa } from "@/providers/mpesa/core/mpesa.fake";
import { liveMpesa } from "@/providers/mpesa/core/mpesa.live";
import type { Mpesa } from "@/providers/mpesa/core/mpesa.service";

/** Builds the M-Pesa the settings ask for: the in-memory fake, or the real one over the given HTTP client. */
export const makeMpesa = (
  settings: MpesaSettings,
  httpClient: Layer.Layer<HttpClient.HttpClient>,
): Layer.Layer<Mpesa> =>
  settings.environment === "fake" ? fakeMpesa(settings) : liveMpesa(settings).pipe(Layer.provide(httpClient));
