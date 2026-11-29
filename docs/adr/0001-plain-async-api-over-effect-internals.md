# Plain async public API, Effect only inside

Pagamoz is a library that other projects use, and not all of them will use Effect. The conventions say to compose Effects throughout, but the public interface is plain `async` functions instead. Expected outcomes, including failed and pending **Charges**, come back as typed values and are never thrown. Effect does the internal work: retries, timeouts, encryption and parsing. It runs at the edge of each public call.

## Considered Options

- **Effect-only API (a service and its layers):** rejected, because every project would have to adopt Effect.
- **Effect and Promise APIs side by side:** rejected, because two ways in means double the surface to document and keep consistent.

## Consequences

Effect projects wrap calls with `Effect.promise`. They lose nothing, because outcomes are values and not errors. Thrown errors are reserved for programmer mistakes, such as invalid configuration.
