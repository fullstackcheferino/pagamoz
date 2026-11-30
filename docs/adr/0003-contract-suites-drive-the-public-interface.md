# Contract suites drive the public interface

The M-Pesa contract suite (`mpesa.contract.ts`) sits beside the `Mpesa` service, as the conventions ask. However, it calls `Pagamoz` and `makePagamoz` from `app/` rather than the service itself. That is an upward import from a provider into the composition root, which the conventions otherwise forbid. The suite goes through the front door because the spec makes the public interface the one test seam. The live code and the fake each apply M-Pesa's rules and the invalid-phone short cut themselves, so the suite must hold both to the same answers. Reading which Provider a request names, and the Effect-to-Promise edge, sit between the service and a caller. A contract that skipped them would not prove what a project actually sees.

The exception covers only `*.contract.ts` and `*.test.ts` files under `src/providers/`, and Biome's import rules encode it. Library code in a provider still never imports `payments/` or `app/`.

## Considered Options

- **Contract against the `Mpesa` service directly:** rejected. It would prove the fake and the live code agree on the service, but not that a project sees the same outcomes and throws through `Pagamoz`.
- **Move the contract into `app/`:** rejected. It is M-Pesa's contract and belongs next to M-Pesa's implementations.
