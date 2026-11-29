# Pagamoz

A payments library for taking and returning money through Mozambican mobile money and, later, other providers, behind one vocabulary that doesn't depend on any single provider.

## Language

**Provider**:
A company that moves the money, such as M-Pesa or e-Mola.
_Avoid_: Gateway, operator, method

**Payer**:
The person or business whose money a **Charge** takes.
_Avoid_: Customer, client, subscriber

**Charge**:
A request to take an amount of money from a **Payer** through a **Provider**, identified by its **Reference**.
_Avoid_: Payment, transaction, C2B, collection

**Refund**:
Returning all or part of a paid **Charge** to its **Payer**. It is a separate money movement with its own **Reference**.
_Avoid_: Reversal, chargeback

**Reference**:
The caller's own identifier for a **Charge** or **Refund**, unique for that **Provider**, and the caller's way to find out what happened to it.
_Avoid_: Third-party reference, order ID

**Provider transaction ID**:
The **Provider**'s own identifier for a completed money movement, returned when a **Charge** is paid.
_Avoid_: Transaction ID, conversation ID

**Pending**:
The state of a **Charge** or **Refund** whose outcome isn't known yet.
_Avoid_: Processing, unknown

**Failure reason**:
Why a **Charge** or **Refund** didn't happen, phrased as what the caller should do next rather than as any **Provider**'s code.
_Avoid_: Error code, response code
