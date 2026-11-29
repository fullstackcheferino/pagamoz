import * as http from "node:http";
import * as https from "node:https";

import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http";

// The real HTTP client, on Node's own http and https modules rather than fetch.
// Creating a Charge or Refund must be sent once, and fetch may send it again by
// itself: it follows redirects, and the Fetch Standard has it resend a request
// answered with 421 Misdirected Request on a new connection. Node's http module
// sends each request exactly once, and every answer, a redirect included, comes back.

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

const send = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  body: Uint8Array | undefined,
  signal: AbortSignal,
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const transport = url.protocol === "http:" ? http : https;
    const headers =
      body === undefined ? request.headers : { ...request.headers, "content-length": `${body.length}` };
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
        const content = nullBodyStatuses.has(status) ? null : Buffer.concat(chunks);
        resolve(new Response(content, { status, headers: readHeaders(incoming.rawHeaders) }));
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
