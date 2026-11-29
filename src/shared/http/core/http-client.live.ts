import * as http from "node:http";
import * as https from "node:https";
import * as zlib from "node:zlib";

import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http";

// The real HTTP client, on Node's own http and https modules rather than fetch.
// Creating a Charge or Refund must be sent once, and fetch may send it again by
// itself: it follows redirects, and the Fetch Standard has it resend a request
// answered with 421 Misdirected Request on a new connection. Node's http module
// sends each request exactly once, and every answer, a redirect included, comes back.
// Unlike fetch it doesn't decompress either, so that is done here.

// Statuses a web Response can't have a body with.
const nullBodyStatuses = new Set([204, 205, 304]);

const readHeaders = (rawHeaders: ReadonlyArray<string>): Headers => {
  const headers = new Headers();
  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    const name = rawHeaders[index];
    const value = rawHeaders[index + 1];
    if (name !== undefined && value !== undefined) headers.append(name, value);
  }
  return headers;
};

// The encodings the client asks for, and decodes.
const acceptEncoding = "gzip, deflate, br";

const decoders: Readonly<Record<string, (content: Buffer) => Buffer>> = {
  identity: (content) => content,
  gzip: zlib.gunzipSync,
  "x-gzip": zlib.gunzipSync,
  deflate: zlib.inflateSync,
  br: zlib.brotliDecompressSync,
};

// Content-Encoding lists the encodings in the order they were applied, so they
// are undone last to first. An unknown one fails, rather than passing on bytes
// that can't be read.
const decode = (content: Buffer, contentEncoding: string | undefined): Buffer =>
  (contentEncoding ?? "")
    .split(",")
    .map((encoding) => encoding.trim().toLowerCase())
    .filter((encoding) => encoding !== "")
    .reduceRight((decoded, encoding) => {
      const decoder = Object.hasOwn(decoders, encoding) ? decoders[encoding] : undefined;
      if (decoder === undefined) throw new Error(`Unsupported Content-Encoding ${encoding}.`);
      return decoder(decoded);
    }, content);

const send = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  body: Uint8Array | undefined,
  signal: AbortSignal,
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const transport = url.protocol === "http:" ? http : https;
    const headers = {
      "accept-encoding": acceptEncoding,
      ...request.headers,
      ...(body === undefined ? {} : { "content-length": `${body.length}` }),
    };
    const outgoing = transport.request(url, { method: request.method, headers, signal }, (incoming) => {
      const chunks: Array<Buffer> = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("error", reject);
      incoming.on("end", () => {
        const status = incoming.statusCode ?? 0;
        if (status < 200 || status > 599) {
          reject(new RangeError(`Unexpected HTTP status ${status}.`));
          return;
        }
        const headers = readHeaders(incoming.rawHeaders);
        let content: Buffer | null = null;
        if (!nullBodyStatuses.has(status)) {
          try {
            content = decode(Buffer.concat(chunks), incoming.headers["content-encoding"]);
          } catch (error) {
            reject(error);
            return;
          }
        }
        // The body is decoded, so these no longer describe it.
        headers.delete("content-encoding");
        headers.delete("content-length");
        resolve(new Response(content, { status, headers }));
      });
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });

export const liveHttpClient: Layer.Layer<HttpClient.HttpClient> = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url, signal) => {
    const { body } = request;
    if (body._tag !== "Empty" && body._tag !== "Uint8Array") {
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.EncodeError({
            request,
            description: `${body._tag} bodies aren't supported`,
          }),
        }),
      );
    }
    return Effect.tryPromise({
      try: () => send(request, url, body._tag === "Empty" ? undefined : body.body, signal),
      catch: (cause) =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, cause }),
        }),
    }).pipe(Effect.map((response) => HttpClientResponse.fromWeb(request, response)));
  }),
);
