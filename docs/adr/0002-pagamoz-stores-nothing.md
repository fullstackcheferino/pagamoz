# Pagamoz stores nothing; the provider holds the record

Pagamoz keeps no records of its own. A **Charge** or **Refund** is recorded at the **Provider**, and `check` asks the provider about it by **Reference**. The calling app stores the reference, and the **Provider transaction ID**, next to its own orders. This keeps the library a plain client, with no database, migrations or second copy of payment data. The cost is that each app has to re-check **Pending** charges itself.

## Considered Options

- **Pluggable storage (`store: postgresStore(db)`):** deferred. It would save each charge before sending and re-check pending ones automatically, but pagamoz would then own tables and need an adapter for each database. It can be added later as an option without changing how `create` and `check` behave. Revisit when a second project ends up writing the same pending re-check job.
- **A separate payments service with its own database:** rejected for now, because it is a different project with its own deployment and authentication.
