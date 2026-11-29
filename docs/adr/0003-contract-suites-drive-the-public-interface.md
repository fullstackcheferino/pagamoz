# Contract suites drive the public interface

The M-Pesa contract suite (`mpesa.contract.ts`) sits beside the `Mpesa` service, as the conventions ask. However, it calls `Pagamoz` and `makePagamoz` from `app/` rather than the service itself. That is an upward import from a provider into the composition root, which the conventions otherwise forbid. The suite goes through the front door because the spec makes the public interface the one test seam. Validation, the invalid-phone short cut and the Effect-to-Promise edge all sit between the service and a caller, and a contract that skipped them would let the fake drift from the real thing where it matters.

The exception covers only `*.contract.ts` and `*.test.ts` files under `src/providers/`, and Biome's import rules encode it. Library code in a provider still never imports `payments/` or `app/`.

## Considered Options

- **Contract against the `Mpesa` service directly:** rejected. It would prove the fake and the live code agree on the service, but not that a project sees the same outcomes and throws through `Pagamoz`.
- **Move the contract into `app/`:** rejected. It is M-Pesa's contract and belongs next to M-Pesa's implementations.
