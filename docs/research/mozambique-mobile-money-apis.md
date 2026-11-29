# Mozambique mobile-money APIs: Vodacom M-Pesa and Movitel e-Mola

Research notes for `pagamoz`, gathered 2026-11-29. Nothing here is a design. It records how the two integrations work, how sure we are of each fact, and what is still unknown.

## How to read the confidence tags

| Tag | Meaning |
| --- | --- |
| **[1P]** | Confirmed by the provider's or regulator's own public material. |
| **[3P-consensus]** | Not in public first-party docs, but several independent third-party implementations agree. |
| **[3P-single]** | Only one third-party source says it, or the sources disagree. Treat it as a hypothesis. |
| **[observed]** | Seen in our own requests to the M-Pesa sandbox (§6.9 and §2.3). |
| **[unknown]** | No usable source was found. |

Code references point to the commit that was read, written as `repo@sha path:line`.

---

## 1. Summary of key findings

1. **M-Pesa Mozambique has a self-service REST/JSON API. Most of its reference docs are behind a login.** The public [Getting Started page](https://developer.mpesa.vm.co.mz/documentation/) covers authentication, the async callback rules and the go-live flow **[1P]**. The per-API reference pages at `/apis/` need an account **[1P]**. Hosts, ports, paths and field names come from a strong third-party consensus. At least eight community SDKs in five languages agree on them **[3P-consensus]**.
2. **M-Pesa has no token endpoint and no session.** The bearer token is the 32-character API key, RSA-encrypted with the account's 4096-bit public key and Base64-encoded **[1P]**. The padding is PKCS#1 v1.5 **[3P-consensus]**. Every operation is a separate service on its own TCP port of the same host. Sandbox C2B, for example, is `https://api.sandbox.vm.co.mz:18352/ipg/v1x/c2bPayment/singleStage/` **[3P-consensus]**.
3. **M-Pesa is synchronous by default.** C2B holds the HTTP request open while the customer gets a USSD PIN prompt. Asynchronous mode exists. You switch it on by registering an HTTPS callback URL, on a port from 11000 to 19000, in the portal account page **[1P]**. The synchronous timeout length is **[unknown]**. Community SDKs set client timeouts of 90 to 120 s.
4. **e-Mola has no public merchant API.** Access needs a commercial contract with Movitel. Movitel then supplies a WSDL URL, gateway username and password, a `partnerCode` and a `key`, and whitelists your server IP. Independent implementers all say so **[3P-consensus]**. We found no first-party public documentation **[unknown]**. Movitel's own e-Mola sites expose only a corporate back-office login ([emola.movitel.co.mz](https://emola.movitel.co.mz/)).
5. **e-Mola runs on Viettel's "BCCS Gateway".** It is a SOAP 1.1 web service with one operation, `gwOperation`. A `wscode` field selects the function: `pushUssdMessage` (C2B), `pushUssdDisbursementB2C`, `pushUssdQueryTrans`, `queryBeneficiaryName` or `queryAccountBalance` **[3P-consensus]**. Responses come in two layers. The outer gateway `<error>` holds an XML string `<original>` with the business `<errorCode>` inside **[3P-consensus]**. Two implementations show the endpoint as a private IP reached over a VPN **[3P-single]**.
6. **The authoritative e-Mola document is "MOVITEL USSD PUSH API SPECIFICATION v1.5".** Several SDKs cite it. An 18-page copy sits on [Scribd](https://www.scribd.com/document/834105718/MOVITEL-USSD-PUSH-API-SPECIFIACTION-v1-5) as an unofficial upload. Its full text was **not** read for this research (see §8). The metadata on its public page confirms the function names and the callback section.
7. **Both providers have serious error-reporting gaps.** On M-Pesa, insufficient-funds failures sometimes come back as `INS-1` or an empty code, and the true reason shows only in Vodacom's back office ([abdulmueid/mpesa-php-api#13](https://github.com/abdulmueid/mpesa-php-api/issues/13)) **[3P-single]**. On e-Mola, a status query's `errorCode` says whether the *query* worked. The outcome of the original transaction is a separate field, `orgResponseCode` (`01` = success, `00` = failed) **[3P-consensus]**.
8. **The two npm reference packages are weak sources.**
   - `nielsero/mpesa-sdk` is a fair M-Pesa client. It is unmaintained (last commit 2024-08-17) and has error-handling problems.
   - `easymozpay-sdk` has no repository. Its M-Pesa production config is wrong: it uses one port and has the `Origin` values swapped.
   - Its e-Mola client calls a placeholder host, `api.emola.co.mz`, which does not resolve.
   - It talks to the providers **directly, not through an aggregator**. It looks speculative rather than tested against either provider (§4.2).
9. **Several aggregators already sell M-Pesa + e-Mola (+ mKesh) behind one REST API:** PaySuite, iMali Way, e2Payments, NetShop and pawaPay. Their published platform fees run to about 3 % on top of operator fees. Under Decreto 99/2019, Banco de Moçambique licenses "agregadores de pagamento" as a category of payment service provider **[1P]**.

---

## 2. Vodacom M-Pesa Mozambique

### 2.1 Where the documentation lives

- **Developer portal:** [developer.mpesa.vm.co.mz](https://developer.mpesa.vm.co.mz/). Its footer says "Powered by Vodafone M-Pesa". The public pages are the landing page and [/documentation/](https://developer.mpesa.vm.co.mz/documentation/). The per-API reference at `/apis/`, the reports and the profile all redirect to login **[1P]**.
- **Service description:** [vm.co.mz "API aberta do M-Pesa"](https://www.vm.co.mz/m-pesa/artigo/api-aberta-do-m-pesa) lists C2B (remote and in-person), B2C, B2B, Reversal and Query Transaction Status. It says C2B works "synchronously and asynchronously" **[1P]**. It does **not** list Query Customer Name.
- **Official SDKs:** none on GitHub. The documentation page says a library file such as `portal-sdk.jar` handles authentication. It also says each API page generates sample code (Java, Python) pre-filled with your keys **[1P]**. A copy of that Python "portal SDK" has been republished inside the PyPI package [`mobile-payments`](https://pypi.org/project/mobile-payments) (`mobile_payments/open_api.py`). It shows the original `APIContext`/`APIRequest` design and PKCS#1 v1.5 encryption.
- **Best third-party transcription of the `/apis/` pages:** `karson/mpesa-php-sdk@c4932ea8685f API.md`. The examples (`T12344C`, `258843330333`, `171717`, `979797`, `5C1400CVRO`) match those every other SDK uses, which suggests they come from the portal. The file also contains two *contradictory* response-code tables. The second one matches `GraHms/mpesa-rust-sdk` and is the one to trust (§2.6).

### 2.2 Onboarding

**Sandbox, self-service [1P]** ([documentation](https://developer.mpesa.vm.co.mz/documentation/)):

1. Sign up on the portal, activate by e-mail link, then add a phone number.
2. Find the **API Key** and **Public Key** in Account Profile. The API key can be rotated with "Renew API Key". Inactive old keys stay visible in reports.
3. Each API page has a request box that calls the sandbox.

**Production, manual [mixed].**

- The portal has a **"Go Live!"** button. It "retrieves the latest generated report from your API Key and send it on" so that Vodafone M-Pesa can "review your API integration and advise if you are able to go live" **[1P]**. You need successful sandbox transactions first.
- The community-described process, from [awesome-mpesa](https://github.com/PauloPhagula/awesome-mpesa) **[3P-single]**:
  1. E-mail `M-Pesa.business@vm.co.mz` to ask for migration.
  2. Submit the legal documents for your entity type.
  3. Negotiate commissions.
  4. Sign a service contract.
  5. Open an **M-Pesa business account**. This is your short code, the Service Provider Code.
  6. Attend back-office training on users, reversals and reports.
  7. Receive production API keys.
- **KYC checklist:** Vodacom's "Checklist para Pessoas Colectivas" v1.7 (12-08-2022), [mirrored on GitHub](https://github.com/PauloPhagula/awesome-mpesa/files/13706274/Checklist.para.Pessoas.Colectivas.-.Versao.1.7.-.2022.pdf), has sections per entity type. It covers commercial companies, sole traders, individuals, associations and NGOs, churches, foreign representations, the state, gambling operators and banks. Typical items are:
  - a signed request letter
  - an activity licence (alvará)
  - a commercial registry certificate less than 3 months old
  - statutes
  - the representatives' IDs
  - NUIT (tax number)
  - the beneficial-ownership structure, with ID for every shareholder at or above 10 %

  Gambling operators also need AML questionnaires and policies. The document is Vodacom's own (it is marked "C2 General"). We have it only as a third-party mirror.
- **Production IP whitelisting:** **[unknown]**. No source mentions it for M-Pesa. It is worth asking Vodacom.
- **Sandbox Service Provider Code:** `171717` in every example **[3P-consensus]**. One user reports `17171` worked ([paymentsds/mpesa-php-sdk#21](https://github.com/paymentsds/mpesa-php-sdk/issues/21)) **[3P-single]**. B2B examples use `979797` as the receiver.

### 2.3 Authentication

**[1P]** ([documentation#authentication](https://developer.mpesa.vm.co.mz/documentation/)):

- The header is `Authorization: Bearer (Encoded API Key)`.
- "The Public Key is a 4096 bit RSA cipher that is encoded using Base64."
- "The API Key is a 32 length string uniquely identifying your account."
- The steps:
  1. Base64-decode the public key.
  2. Create an RSA cipher from it.
  3. Encrypt the API key.
  4. Base64-encode the result.
- The official Java sample uses `Cipher.getInstance("RSA")`. Padding is not stated. Oracle notes that defaults for an unspecified transformation are provider-specific ([Oracle JDK 21 providers](https://docs.oracle.com/en/java/javase/21/security/oracle-providers.html)).

**Padding: PKCS#1 v1.5 [3P-consensus].** These all use it:

- the republished Vodafone Python portal SDK (`mobile_payments/open_api.py:29-36`, `Crypto.Cipher.PKCS1_v1_5`)
- `nielsero/mpesa-sdk@4b23e0117548 src/utils.ts:9-17` (`RSA_PKCS1_PADDING`, key imported as DER/SPKI)
- `ivanruby/mpesa-mz-nodejs-lib@3a7b74498b17 src/transaction.js:240` (`encryptionScheme: 'pkcs1'`)
- `easymozpay-sdk@1.0.7 dist/index.js:53-56`
- BarberOS (`RSAES-PKCS1-V1_5` via node-forge)

**Key format.** The portal hands out the public key as a bare Base64 DER SubjectPublicKeyInfo blob. You either import it as DER/SPKI or wrap it in `-----BEGIN PUBLIC KEY-----` PEM armour, which is what most SDKs do.

**Observations, inferred from the scheme:**

- There is no expiry, no session and no token endpoint. `karson`'s API.md says tokens come from an "authentication endpoint" and expire, with a JWT example. That contradicts the first-party page and is wrong.
- RSA PKCS#1 v1.5 is randomised, so every token looks different. Each one still decrypts to the same long-lived API key, so a leaked token works like a leaked key until you rotate it.
- A 4096-bit key gives a 512-byte ciphertext, which is a 684-character Base64 token. The 32-byte key is well under PKCS#1 v1.5's 501-byte plaintext limit.

**Other headers.**

- `Content-Type: application/json` **[3P-consensus]**.
- `Origin` must be present, but its value isn't checked **[observed]** in the sandbox. Every SDK uses `developer.mpesa.vm.co.mz` for the sandbox, and for production they use the same value, `*`, or a user-configured one. A status lookup for an unknown reference, 2026-11-29:

  | `Origin` sent | Sandbox answer |
  | --- | --- |
  | `developer.mpesa.vm.co.mz` | 400 `INS-20`, a normal answer |
  | `*` | 400 `INS-20`, a normal answer |
  | `https://example.com` | 400 `INS-20`, a normal answer |
  | no header | 403 `Origin header is missing` |

  So the gateway only checks that the header is there, and pagamoz always sends `Origin: *` in both environments. Production hasn't been tried yet **[unknown]**: confirm it on the first production charge.
- The Python portal SDK also sets `Host` (`open_api.py:43`).

### 2.4 Hosts and ports

DNS check, 2026-11-29:

- `api.sandbox.vm.co.mz` and `api.vm.co.mz` both resolve to Imperva (`*.impervadns.net`, 45.60.76.192). Both sit behind a WAF/CDN.
- `api.mpesa.vm.co.mz` does **not** resolve. The production host hard-coded in paymentsds JS and Python (`paymentsds/mpesa-js-sdk@91c7254a740a src/constants.js:35`) is therefore wrong. paymentsds PHP, karson and nielsero use `api.vm.co.mz`.

All rows below are **[3P-consensus]**: karson, nielsero, paymentsds (JS, PHP, Python), abdulmueid, ivanruby and the Android `realdm/mpesasdk`.

| Operation | Port | Path | Method | Params in |
| --- | --- | --- | --- | --- |
| C2B single stage | 18352 | `/ipg/v1x/c2bPayment/singleStage/` | POST | JSON body |
| B2C | 18345 | `/ipg/v1x/b2cPayment/` | POST | JSON body |
| B2B | 18349 | `/ipg/v1x/b2bPayment/` | POST | JSON body |
| Query transaction status | 18353 | `/ipg/v1x/queryTransactionStatus/` | GET | query string |
| Reversal | 18354 | `/ipg/v1x/reversal/` | PUT | JSON body |
| Query customer name | 19323 | `/ipg/v1x/queryCustomerName/` | GET | query string |

Notes:

- Production uses the same ports on `api.vm.co.mz` **[3P-consensus]**. `realdm/mpesasdk` uses `https://api.vm.co.mz:18352` for production C2B. `easymozpay-sdk` uses `:18346` for *every* production call and `:18352` for every sandbox call (`dist/index.js:75`). No other source supports that, so it is almost certainly a bug.
- Query customer name, on port 19323, comes only from karson and nielsero **[3P-single]**. Vodacom's public service description does not list it.
- The trailing slash in each path is part of every implementation. Keep it.
- Firewalls must allow outbound traffic to these ports. Shared hosts often block non-standard ports, and paymentsds tells users to make sure port 18352 is open ([paymentsds/mpesa-python-sdk README](https://github.com/paymentsds/mpesa-python-sdk)).

### 2.5 Operations: request and response fields

Every field is a **string** in JSON. Request fields start with `input_` and response fields with `output_`. This section follows karson `API.md`, cross-checked against the other SDKs **[3P-consensus unless noted]**.

**C2B (customer pays merchant).** The gateway sends a USSD push to the customer to collect their PIN.

| Field | Example | Notes |
| --- | --- | --- |
| `input_TransactionReference` | `T12344C` | INS-17 says the length must be 1 to 20. paymentsds requires `^\w+$`. |
| `input_CustomerMSISDN` | `258843330333` | `258` + 9 digits, prefix 84 or 85 (§6.2). |
| `input_Amount` | `10` | String. Some SDKs send `10.00` (ivanruby `toFixed(2)`, BarberOS). The paymentsds regex `^[1-9][0-9]*(\.[0-9]+)?$` allows both. |
| `input_ThirdPartyReference` | `11114` | "Unique third party system reference". Duplicates give `INS-10`. |
| `input_ServiceProviderCode` | `171717` | The merchant short code. paymentsds requires 5 to 6 digits. |

The response has `output_ConversationID`, `output_TransactionID`, `output_ResponseCode`, `output_ResponseDesc` and `output_ThirdPartyReference`. A real sandbox response is quoted in the [mpesa-node-api README](https://github.com/thatfiredev/mpesa-node-api).

**B2C (merchant pays customer).** The fields are the same as C2B. `input_ServiceProviderCode` is the account that gets debited. There is no PIN prompt.

**B2B.**

- `input_TransactionReference`, `input_Amount` and `input_ThirdPartyReference`.
- `input_PrimaryPartyCode` is the payer short code.
- `input_ReceiverPartyCode` is the payee short code.

karson, nielsero and paymentsds all use `input_PrimaryPartyCode`. `easymozpay-sdk` sends `input_ServiceProviderCode` instead (`dist/index.js:140-147`), against the consensus.

**Query transaction status (GET).**

- Parameters: `input_ThirdPartyReference`, `input_QueryReference` and `input_ServiceProviderCode`. `input_QueryReference` can be the Transaction ID or the Conversation ID. karson also lists ThirdPartyReference as a valid query reference **[3P-single]**.
- Response: `output_ConversationID`, `output_ResponseCode`, `output_ResponseDesc`, `output_ThirdPartyReference` and `output_ResponseTransactionStatus`. The listed values for the last one are `Cancelled`, `Completed`, `Expired` and `N/A`. karson's second table adds `Pending` and `Failed` **[3P-single]**.

**Reversal (PUT).**

- `input_TransactionID` is the ID of the successful original transaction.
- `input_SecurityCredential` and `input_InitiatorIdentifier` are both generated by Vodacom, separately from the API key. The examples are `Mpesa2019` and `MPesa2018`.
- `input_ThirdPartyReference` and `input_ServiceProviderCode`.
- `input_ReversalAmount` is optional and allows a partial reversal. karson, nielsero and ivanruby use this name. paymentsds and easymozpay send `input_Amount`, which is a minority and probably wrong.
- karson parses `output_ReversalTransactionID` and `output_ReversalAmount` from the response **[3P-single]**.

**Query customer name (GET).**

- Parameters: `input_CustomerMSISDN`, `input_ThirdPartyReference` and `input_ServiceProviderCode`.
- The response fields disagree:
  - nielsero types `output_CustomerName`, `output_ResultCode` and `output_ResultDesc`.
  - karson parses `output_CustomerMSISDN`, `output_FirstName` and `output_SecondName`, and says the names come back obfuscated.

  Both are **[3P-single]**.

### 2.6 Response codes

The table below is karson `API.md`'s second table. `GraHms/mpesa-rust-sdk@d829b91fa7de src/err.rs:60-93` encodes the same code to HTTP-status mapping independently **[3P-consensus]**. Other tables disagree:

- karson's first table and `ResponseCodes.php` give INS-2 = "Not enough balance" and INS-5 = "Transaction expired".
- techsolutions' table assigns INS-9 = failed, INS-15 = duplicate, INS-22 = timeout and so on.

Those look invented. The Vodafone global OpenAPI portal ([openapiportal.m-pesa.com](https://openapiportal.m-pesa.com/api-documentation)) appears to use the same INS family, but it is a JavaScript single-page app and could not be read here.

| HTTP | Code | Description | Retry? (observation, not a rule) |
| --- | --- | --- | --- |
| 200/201 | INS-0 | Request processed successfully | n/a |
| 500 | INS-1 | Internal Error | Do not blindly retry money movement. Query status first, because INS-1 also hides real failures (#13). |
| 401 | INS-2 | Invalid API Key | No. Configuration problem. |
| 401 | INS-4 | User is not active | No |
| 401 | INS-5 | Transaction cancelled by customer | No. The user can start again. |
| 401 | INS-6 | Transaction Failed | No |
| 408 | INS-9 | Request timeout | Outcome unknown. Query status. |
| 409 | INS-10 | Duplicate Transaction | No. The reference was reused. Query the original. |
| 400 | INS-13 | Invalid Shortcode Used | No |
| 400 | INS-14 | Invalid Reference Used | No |
| 400 | INS-15 | Invalid Amount Used | No |
| 503 | INS-16 | Unable to handle the request due to a temporary overloading | Yes, with backoff |
| 400 | INS-17 | Invalid Transaction Reference. Length Should Be Between 1 and 20. | No |
| 400 | INS-18 | Invalid TransactionID Used | No |
| 400 | INS-19 | Invalid ThirdPartyReference Used | No |
| 400 | INS-20 | Not All Parameters Provided. Please try again. | No |
| 400 | INS-21 | Parameter validations failed. Please try again. | No |
| 400 | INS-22 | Invalid Operation Type | No |
| 400 | INS-23 | Unknown Status. Contact M-Pesa Support | Outcome unknown |
| 400 | INS-24 | Invalid InitiatorIdentifier Used | No |
| 400 | INS-25 | Invalid SecurityCredential Used | No |
| 400 | INS-26 | Not authorized | No |
| 400 | INS-993 to INS-998 | Direct debit missing / already exists; customer profile problem; customer account not active; linking transaction not found; invalid market | No |
| 400 | INS-2001 | Initiator authentication error | No |
| 400 | INS-2002 | Receiver invalid | No |
| 422 | INS-2006 | Insufficient balance | No |
| 400 | INS-2051 | MSISDN invalid | No |
| 400 | INS-2057 | Language code invalid | No |

Observations:

- Business failures come back as **non-2xx HTTP statuses with a JSON body**, so a client must parse the body on 4xx as well. `nielsero` returns the parsed body for any status below 500 and throws only for 500 and above (`src/core.ts:99-110`). That means an `INS-1` (HTTP 500) shows up as an exception, while `INS-5` (401) comes back as a normal return value.
- A generic error body `{ "output_error": "..." }` is typed in nielsero (`src/types.ts`) **[3P-single]**.
- The "Retry?" column is our reading of the code meanings. Vodacom publishes no retry guidance **[unknown]**.

### 2.7 Synchronous and asynchronous behaviour, callbacks and timeouts

- **[1P]** APIs are synchronous by default. "To change them to asynchronous, the asynchronous response endpoint URL must be registered on the Account page." "Only secure HTTP (https) connections are allowed". "The allowed port range is [11000,19000]."

  So the callback URL must be HTTPS on a port from 11000 to 19000, not 443. It is configured once per account, not per request. There is **no** callback-URL request parameter, which is the question asked in [paymentsds/mpesa-php-sdk#20](https://github.com/paymentsds/mpesa-php-sdk/issues/20).
- **Async immediate response:** `output_ConversationID`, `output_ThirdPartyReference`, `output_ResponseCode` and `output_ResponseDesc`, with no TransactionID yet **[3P-single, karson]**.
- **Async callback body sent to you:** `input_OriginalConversationID`, `input_ThirdPartyReference`, `input_TransactionID`, `input_ResultCode` (e.g. `0`) and `input_ResultDesc` **[3P-single, karson]**.
- **Your reply to the callback:** `output_OriginalConversationID`, `output_ResponseCode` (`0`), `output_ResponseDesc` and `output_ThirdPartyConversationID` **[3P-single, karson]**.
- **Callback security:** no signature or authentication scheme is described anywhere **[unknown]**. A received callback should be treated as a hint, and the outcome confirmed with Query Transaction Status. That is our inference.
- **Synchronous C2B timeout:** **[unknown]**. Client timeouts in the wild are:
  - nielsero 120 s, C2B only (`src/core.ts:94`)
  - karson 90 s
  - paymentsds 0 by default, which means no timeout (`src/configuration.js:10`)

  Users report timeouts on every PIN-confirmed request when the client timeout is too short ([paymentsds/mpesa-js-sdk#44](https://github.com/paymentsds/mpesa-js-sdk/issues/44)). The server-side expiry gives `INS-9` (408) or a status of `Expired`.

### 2.8 Sandbox and production differences

| | Sandbox | Production |
| --- | --- | --- |
| Host | `api.sandbox.vm.co.mz` **[3P-consensus]** | `api.vm.co.mz` **[3P-consensus]**. Not `api.mpesa.vm.co.mz`, which does not resolve. |
| Ports | 18345/18349/18352/18353/18354/19323 | Same **[3P-consensus]** |
| Credentials | Self-service in the portal **[1P]** | Issued after the contract **[3P-single]** |
| Origin | Any value; only its presence is checked **[observed]** (§2.3). pagamoz sends `*`. | **[unknown]**. pagamoz sends `*`; confirm on the first production charge. |
| Test MSISDN | `258843330333` appears in every example **[3P-consensus]**. Whether the sandbox accepts other numbers is **[unknown]**. | Real 84/85 numbers |

---

## 3. Movitel e-Mola

### 3.1 Is there a public merchant API?

No. **[3P-consensus]**, from every independent implementation:

- `techsolutions-projects/mobile-wallet-sdk` README §16: "Não pública — obtida via acordo de parceria com a Movitel".
- `osvaldogeraldo/emola_sdk` README: credentials and WSDL are "delivered by e-Mola only after a contract is signed, together with the server IP whitelist".
- `kmuerembe/manchamba-digital-hub` README: "Pede à Movitel a integração e-Mola API".

Movitel's public sites:

- [movitel.co.mz](https://www.movitel.co.mz/) has no merchant or API content.
- [emola.movitel.co.mz](https://emola.movitel.co.mz/) is the "M-mola System" corporate portal: a login with OTP, available in English, Portuguese and **Vietnamese**. Its hotline is 861861861.
- `emola.co.mz` resolved, but refused HTTPS on 2026-11-29.

The e-Mola Business app exists on the [App Store](https://apps.apple.com/us/app/e-mola-business/id1568104155) but documents no API. No first-party onboarding requirements were found **[unknown]**. Expect a KYC package similar to Vodacom's.

### 3.2 Transport and authentication

**[3P-consensus]** across go-emola, bluteki and osvaldogeraldo (PHP, `ext-soap`), techsolutions, BarberOS, apirpa, manchamba and easymozpay:

- **SOAP 1.1** over HTTP(S). The XML namespace is `http://webservice.bccsgw.viettel.com/`, so this is Viettel's BCCS Gateway. Movitel is Viettel's Mozambican operator. The inner response namespace is `http://services.wsfw.vas.viettel.com/`.
- **Endpoint:** `.../BCCSGateway/BCCSGateway`, with a `?wsdl` variant. Movitel supplies it per partner. Examples:
  - `https://<ip>:<port>/BCCSGateway/BCCSGateway?wsdl` (osvaldogeraldo, apirpa, techsolutions)
  - UAT `http://10.229.16.29:8520/BCCSGateway/BCCSGateway` and PROD `http://10.229.16.30:9821/BCCSGateway/BCCSGateway` "for the Movitel VPN environment" (`yannickRafael/go-emola@76c9330851ab examples/c2b_payment/.env.example`) **[3P-single]**. Those are RFC 1918 addresses, so the gateway is reached through a site-to-site VPN, and in that example over plain HTTP.
  - apirpa turns off TLS verification and enables legacy renegotiation (`SSL_OP_LEGACY_SERVER_CONNECT`). That suggests old or self-signed TLS on HTTPS deployments **[3P-single]**.
- **Credentials:** four secrets plus the URL.
  - `username` and `password` go *inside* `<Input>`, not in a SOAP header. osvaldogeraldo calls them "encrypted" values assigned by e-Mola: 32-hex-character strings.
  - `partnerCode` and `key` are sent as `<param>`s on every call. Keep `partnerCode` a string because it can have leading zeros, e.g. `00204`.
  - Authentication is **also tied to source IP**. Gateway errors mention "check username, password and your IP Address", and there is an "IP not allowed" code (§3.5).
- **Headers:** `Content-Type: text/xml`, plus a `SOAPAction` whose value varies (`#POST` in go-emola, `gwOperation` in BarberOS). How strict the server is about it is **[unknown]**.

Request envelope, as built by go-emola `internal/soap/envelope.go:206-325` and the others:

```xml
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
                  xmlns:web="http://webservice.bccsgw.viettel.com/">
  <soapenv:Header/>
  <soapenv:Body>
    <web:gwOperation>
      <Input>
        <username>…</username>
        <password>…</password>
        <wscode>pushUssdMessage</wscode>
        <param name="partnerCode" value="…"/>
        <param name="msisdn" value="86xxxxxxx"/>
        …
        <rawData>?</rawData>
      </Input>
    </web:gwOperation>
  </soapenv:Body>
</soapenv:Envelope>
```

Response shape:

```text
Envelope > Body > gwOperationResponse > Result
  <error>       gateway code ("0" = accepted)
  <description> gateway reason
  <original>    a whole escaped/CDATA SOAP envelope:
                  S:Envelope > S:Body > ns2:<wscode>Response > return
                    <errorCode>, <message>, <reqeustId>   (sic, "reqeustId")
                    plus per-function fields (orgResponseCode, balance, …)
  <gwtransid>   gateway transaction id
```

The `reqeustId` misspelling is real. go-emola, bluteki, BarberOS, easymozpay and the Scribd metadata all reproduce it, and it also appears in the JSON callback.

### 3.3 Functions (`wscode`)

| wscode | Purpose | Params (all strings) | Confidence |
| --- | --- | --- | --- |
| `pushUssdMessage` | C2B: USSD push, customer enters PIN | `partnerCode`, `msisdn`, `smsContent`, `transAmount`, `transId`, `language` (`pt`/`en`), `refNo`, `key` | [3P-consensus] |
| `pushUssdDisbursementB2C` | B2C payout, no PIN | `partnerCode`, `msisdn`, `smsContent`, `transAmount`, `transId`, `key` | [3P-consensus]. Must be enabled per partner, otherwise code `24` (osvaldogeraldo). techsolutions says B2C "depends on the agreement". |
| `pushUssdQueryTrans` | Status of an earlier transaction | `partnerCode`, `transId`, `key`, `transType` | [3P-consensus] on the name. **`transType` values disagree** (below). |
| `queryBeneficiaryName` | Masked wallet-owner name (e.g. `A*** B***`) | `transId`, `partnerCode`, `msisdn`, `key` | [3P-consensus] |
| `queryAccountBalance` | Partner account balance | `transId`, `partnerCode`, `key` | [3P-consensus] |

The Scribd page metadata (§8) confirms `pushUssdMessage` (p. 6), `pushUssdQueryTrans` (p. 8), `pushUssdDisbursementB2C`, `queryAccountBalance` and `orgResponseCode` (p. 9), a "Callback function" (p. 12) and `balance` (p. 15). It does not confirm `queryBeneficiaryName`.

Field rules come from osvaldogeraldo, which says it follows spec v1.5. They are corroborated by the matching techsolutions error enum **[3P-consensus on codes, 3P-single on the numbers]**:

- `msisdn`: 9 digits, no country code, prefix 86 or 87. This is the opposite of M-Pesa, which wants `258` + 9 digits.
- `transId`: unique per request, at most 50 characters (code `09`). Reuse gives code `14`.
- `smsContent`: at most 150 characters for C2B (code `08`) and at most 100 for the B2C remark.
- `refNo`: there is an "invalid refNo" code `23`. Its format is **[unknown]**.

**`transAmount` format conflicts:**

- osvaldogeraldo changelog 1.1.0: the gateway rejects whole amounts without decimals with "Invalid amount", so send `"1500.00"`.
- techsolutions sends whole numbers *without* decimals.
- pawaPay's [provider table](https://docs.pawapay.io/v2/docs/providers) says Movitel deposits do *not* support decimals, while payouts allow 2.

The rules may differ between C2B and B2C or between deployments. **[3P-single, conflicting]**

**`transType` for `pushUssdQueryTrans` conflicts:**

- `C2B` / `B2C` (osvaldogeraldo, manchamba)
- `QUERY_TXN` (techsolutions, BarberOS)
- `1` (easymozpay, commented "Assuming…")

The Scribd metadata puts "C2B" and "B2C" as transaction types on p. 9, which slightly favours `C2B`/`B2C`. **[unknown]**

### 3.4 Synchronous and asynchronous behaviour, callbacks and timeouts

- **Mode is a per-partner account setting, not a request parameter [3P-consensus]**. go-emola `pkg/payment/service.go:370-372`: "Depending on your Movitel account setup, this will either block until the user enters their PIN (Sync) or return immediately with code 22 (Async processing)". The Scribd metadata lists "synchronously" and "asynchronous processing" on p. 6.
- **Sync C2B:** the call returns once the customer answers, or after **60 s** with code `11` ("customer did not enter PIN"). Client timeout advice is 90 to 120 s (osvaldogeraldo README) **[3P-single]**.
- **Async C2B:** the response carries `errorCode` `22` ("Push message done"). Movitel then POSTs **JSON** to a partner URL registered with Movitel. go-emola `pkg/webhook/models.go` and manchamba `src/routes/api/pagamentos/emola-callback.ts` agree independently on the format **[3P-consensus]**:
  - Callback body: `{ "reqeustId", "transId", "refNo", "errorCode", "message" }`.
  - Expected reply: `{ "responseCode": "0", "message": "Success callback" }`.
  - go-emola warns that Movitel may retry if you don't acknowledge.
  - No signature is described. manchamba adds its own optional shared secret.
- **Status query:** the response's `errorCode` = `0` means the query worked. `orgResponseCode` gives the original outcome: `01` = succeeded, `00` = failed, anything else = treat as pending. `orgResponseMessage` comes with it. Sources: osvaldogeraldo README and BarberOS `payment-providers.ts`. **[3P-consensus]**
- **B2C is synchronous.** `0` means the money was sent. Never resend a B2C whose result you don't know; query with the same `transId` instead (osvaldogeraldo) **[3P-single]**.
- **Refunds and reversals:** no `wscode` for them appears in any source **[unknown]**.

### 3.5 Error codes

There are two levels. The **business** code (`original/.../errorCode`) has **[3P-consensus]**: osvaldogeraldo's README and techsolutions' `GatewayResponseCode.php:62-85` list the same set and both cite spec v1.5.

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `02` | Login failed: client IP not valid |
| `03` | Transaction failed |
| `05` | Invalid partner code |
| `06` | Invalid amount |
| `07` | Invalid MSISDN |
| `08` | Text longer than 150 characters |
| `09` | transId longer than 50 characters |
| `10` | MSISDN not in whitelist (likely the test/pilot whitelist) |
| `11` | Customer did not enter PIN (timeout) |
| `12` | Customer has no e-Mola account |
| `13` | Original request id not found |
| `14` | transId already exists. **Query, do not resend.** |
| `15` | Request does not exist |
| `20` | MSISDN is in another process (a concurrent push to the same number) |
| `22` | Push message done (async mode, pending) |
| `23` | Invalid refNo (techsolutions only) |
| `24` | Function not supported (e.g. B2C not enabled) |
| `25` / `26` | Invalid loto service / number (techsolutions only) |
| `27` | Payment request not found |
| `28` | Transaction has been processed |
| `98` | Login failed: invalid user |
| `99` | Error while processing |

Codes may arrive with or without a leading zero (`07` and `7`). techsolutions normalises them (`fromEMolaCode`). manchamba maps `01` to "insufficient balance" and `07` to "refused", which contradicts the table. Treat that file as unreliable.

**Gateway** code (`Result/error`) is **[3P-single, conflicting]**:

- Both sources agree that `0` = OK and that `6003` relates to login or IP. bluteki's fake returns `6003` with "Login failed. Please check username, password and your IP Address…".
- techsolutions lists a full BCCS table:
  - 1000–1002: username
  - 2000–2007: wscode or webservice problems, 2007 = timeout
  - 3000: client not found
  - 4000/4001: bad format
  - 5000: too many requests
  - 6000–6005: system overloaded, no access right, access expired, login failed, login invalid username, DOM error
  - 7000/7001: database
  - 8000: incorrect IP
  - 9001/9002: exception or SOAP input error
- osvaldogeraldo gives different meanings for some of the same numbers: 6001 = login failed, 6005 = IP not allowed, 9002 = too many requests, 2001/4001 = web service inactive.

Normalisation should keep the raw code and avoid trusting either mapping too much.

---

## 4. Reference library analysis

### 4.1 `nielsero/mpesa-sdk` (npm `mpesa-sdk` 0.7.1)

[Repository](https://github.com/nielsero/mpesa-sdk), read at `4b23e0117548`. Last commit 2024-08-17. 76 downloads in the last month.

- **Scope:** M-Pesa only. It calls the provider directly. It wraps all six operations, including Query Customer Name on port 19323. The ports and paths match the consensus (`src/core.ts:65-331`). Production is `api.vm.co.mz` (`src/utils.ts:26-27`). B2B uses `input_PrimaryPartyCode` (`:193`), reversal uses PUT with `input_ReversalAmount` (`:350-357`), and queries use GET (`:249, :299`).
- **Auth:** imports the key as DER/SPKI and uses PKCS#1 v1.5 (`src/utils.ts:9-17`).
- **Problems:**
  - `getBearerToken` swallows errors and returns `null`, so a bad key silently sends `Bearer null` (`src/utils.ts:21`).
  - The 120 s timeout applies only to C2B (`:94`).
  - Responses for HTTP statuses below 500 are returned as data, and 500 and above throw. Callers therefore see some INS codes as values and others as exceptions (`:99-110`).
  - The config is mutable after construction (`updateConfiguration`).
  - The amount is a `number` that gets stringified, with no decimal control.
  - There is no MSISDN or reference validation and no async/callback support.
  - The only tests cover configuration.
- **Credit:** its README credits `mpesa-node-api` and `mpesa-mz-nodejs-lib` as inspiration.

### 4.2 `easymozpay-sdk` (npm 1.0.7)

[npm](https://www.npmjs.com/package/easymozpay-sdk). Read from the tarball, including `sourcesContent` in the source maps.

- **Provenance:** one version only, published 2026-04-14 from a local file path (`_resolved: /home/delcio/.../easymozpay-sdk-latest.tgz`). It has **no `repository` field**, and no GitHub repo or code was found under that name. It depends only on `axios`.
- **Direct or aggregator: direct.** The README says it "connects directly to M-Pesa and e-Mola APIs. It does NOT depend on any EasyMozPay Cloud services". The code agrees. There is no aggregator URL, and it calls `api.*.vm.co.mz` and a BCCS SOAP endpoint itself.
- **M-Pesa client: wrong in several places.**
  - It uses one base URL per environment: production `https://api.vm.co.mz:18346`, commented "Verify production URL", and sandbox `:18352`. Every operation therefore goes to the C2B port in the sandbox and to an unsupported port in production (`dist/index.js:75`).
  - The default `Origin` is reversed: production gets `api.sandbox.vm.co.mz` and the sandbox gets `developer.mpesa.vm.co.mz` (`:72`).
  - B2B sends `input_ServiceProviderCode` instead of `input_PrimaryPartyCode`.
  - Reversal is POST with `input_Amount` instead of PUT with `input_ReversalAmount`.
  - Query strings are built without URL-encoding.
  - The source comments read like guesses ("Usually involves encrypting API Key with Public Key or just base64 encoding").
- **e-Mola client: shape only.**
  - It covers just `pushUssdMessage` and `pushUssdQueryTrans` (with `transType: "1"`, commented "Assuming 1 is for normal transaction query… Specifics not fully clear in snippet").
  - The default base URL is `https://api.emola.co.mz/BCCSGateway`, commented `// Placeholder` (`:218-219`). That host does not resolve.
  - It builds XML by string interpolation **without escaping** (`buildSoapEnvelope`), which opens it to XML injection through `smsContent` and similar fields.
  - It parses responses with regexes and treats `<error>0</error>` as success. That ignores the inner business `errorCode`, so a pending (`22`) or timed-out (`11`) push would be reported as `success`.
  - It catches all errors and returns them as `NETWORK_ERROR` values.
- **Verdict:** useful only as corroboration of field names that it shares with other sources. Not reliable for anything it alone claims.

### 4.3 Other M-Pesa community efforts

| Project | Language | State | Notes |
| --- | --- | --- | --- |
| [paymentsds/mpesa-js-sdk](https://github.com/paymentsds/mpesa-js-sdk) (`@paymentsds/mpesa`) | JS | 0.1.0-alpha-9 (2022-09), last commit 2023-11. 306 downloads/month. | Operation table and validation regexes (`src/constants.js:38-158`). Wrong production host `api.mpesa.vm.co.mz`. Reversal uses `input_Amount`. Some issues have stayed open for years. Sibling [PHP](https://github.com/paymentsds/mpesa-php-sdk) and [Python](https://github.com/paymentsds/mpesa-python-sdk) SDKs, last updated 2022–2023. |
| [karson/mpesa-php-sdk](https://github.com/karson/mpesa-php-sdk) | PHP | Active (2026-03) | Best transcription of the API docs (`API.md`). Its default User-Agent is `Hypertech/MpesaPHP-SDK` (`src/Mpesa.php:271`). PaySuite is built by Hypertech, Lda, so this SDK is probably theirs (inference). It sets `'verify' => false`, which disables TLS verification (`:250`). |
| [abdulmueid/mpesa-php-api](https://github.com/abdulmueid/mpesa-php-api) | PHP | Last commit 2020 | Same ports. Its issues are useful field reports: #13 (INS-1 or an empty code hiding insufficient funds) and #1 (MSISDN normalisation). |
| [thatfiredev/mpesa-node-api](https://github.com/thatfiredev/mpesa-node-api) | JS | npm `mpesa-node-api` 1.1.0 (2022). 464 downloads/month, the most of any. | C2B and B2C only. Its README quotes a real response. |
| [ivanruby/mpesa-mz-nodejs-lib](https://github.com/ivanruby/mpesa-mz-nodejs-lib) | JS | npm 0.8.1 (2023) | Restricts the MSISDN to 84/85, formats amounts with `toFixed(2)`, uses PKCS#1. |
| [GraHms/mpesa-rust-sdk](https://github.com/GraHms/mpesa-rust-sdk) | Rust | 2023 | Error enum matches the trusted code table. |
| [realdm/mpesasdk](https://github.com/realdm/mpesasdk) | Android/Kotlin | 2024 | Production C2B is `https://api.vm.co.mz:18352`. |
| [PauloPhagula/awesome-mpesa](https://github.com/PauloPhagula/awesome-mpesa) | List | 2025 | Process notes, the KYC checklist and legal PDFs. |

### 4.4 e-Mola community efforts

The details are in §3. None of these is official, and all were written against the non-public spec:

- [yannickRafael/go-emola](https://github.com/yannickRafael/go-emola) (Go, 2026-03): the cleanest model of the two-layer response and the callback.
- [osvaldogeraldo/emola_sdk](https://github.com/osvaldogeraldo/emola_sdk) (PHP, 2026-11-25): a fork of [bluteki/emola-sdk](https://github.com/bluteki/emola-sdk) (2024) with the richest field and error documentation.
- [TECHSOLUTIONS-PROJECTS/mobile-wallet-sdk](https://github.com/TECHSOLUTIONS-PROJECTS/mobile-wallet-sdk) (Laravel, 2026-04): a unified M-Pesa + e-Mola + aggregator driver with a normalised code enum. Its M-Pesa code table is wrong.
- [kmuerembe/manchamba-digital-hub](https://github.com/kmuerembe/manchamba-digital-hub), [edmundokutuzov333/BarberOS](https://github.com/edmundokutuzov333/BarberOS) and [afonsoDomingos/apirpa](https://github.com/afonsoDomingos/apirpa): app code with both providers side by side, useful as unified-abstraction prior art. BarberOS's `ProviderResult { status: paid|failed|pending, retryable }` is one example.

---

## 5. Aggregators and alternatives

| Aggregator | Wallets | API shape | Published pricing | Sandbox | Regulatory claim (unverified unless noted) |
| --- | --- | --- | --- | --- | --- |
| [PaySuite](https://paysuite.co.mz/en/) ([docs](https://paysuite.tech/docs)) | M-Pesa, e-Mola, mKesh, Ponto24, cards | REST, Bearer token, needs a company account. `POST /api/v1/payments` returns a `checkout_url` (hosted checkout and redirect). Has refunds, payouts (MZN only, 1 to 1,000,000), HMAC-SHA256 `X-Signature` webhooks with 5 retries, and a limit of 100 requests/min. | 3 % platform + operator fee (6 % total on M-Pesa). No setup or monthly fee. | The FAQ says "We do not currently offer a test environment". | "Approved by the Banco de Moçambique Sandbox". Built by Hypertech, Lda. |
| [iMali Way](https://www.imaliway.co.mz/) | M-Pesa, e-Mola, mKesh, cards, PayPal, wallets | REST `https://api.imaliway.co.mz/v1/payments`, `sk_live_…` keys, status `pending_customer_action`, webhooks, SDKs | 1.5–4.5 %. The calculator shows 3 % for the wallets. | Yes, a separate test key | Operated by PAYTEK. Claims a BdM licence and sandbox approval, an INTIC licence and PCI DSS. |
| [e2Payments](https://e2payments.explicador.co.mz/) (Explicador) | M-Pesa, e-Mola (+ cards) | OAuth2 client credentials (`/oauth/token`), `POST /v1/c2b/{mpesa\|emola}-payment/{wallet_id}` ([example app](https://github.com/Explicador/Mpesa-eMola-e2PaymentsApp)) | Monthly plans: MT0 / 159 / 899 / 1699 | Test wallets on the free plan | none found |
| [NetShop](https://www.netshop.co.mz/produtos/gateway-api) | M-Pesa (main). e-Mola and mKesh appear only in the minimums list. | REST, scoped keys, HMAC webhooks retried for 72 h, `Idempotency-Key` | not stated. Minimum 10 MT for the wallets. | "100% LIVE", no sandbox | none |
| [pawaPay](https://docs.pawapay.io/v2/docs/providers) | `VODACOM_MOZ`, `MOVITEL_MOZ` | Pan-African REST API | not public | yes | PSP licence from BdM to its subsidiary Quidexplus Mozambique, reported 2026-10-08 ([The Paypers](https://thepaypers.com/payments/news/pawapay-secures-payment-service-provider-licence-in-mozambique), [Tech-ish](https://tech-ish.com/2026/10/08/pawapay-gets-a-bank-of-mozambique-licence-to-sign-up-merchants-directly/)). The licence category is unconfirmed. |

Also seen but not examined: [ZumboPay](https://zumbopay.com/pagamentos/metodos-pagamento), [Brilliant Mind integration services](https://brilliantmind.co.mz/servicos/integracao-m-pesa-e-mola), [EACACIA / Vitae ERP](https://github.com/TECHSOLUTIONS-PROJECTS/mobile-wallet-sdk) (preset in techsolutions `src/Enums/ExternalGatewayPreset.php`) and [dLocal Mozambique payouts](https://docs.dlocal.com/docs/mozambique-payouts-v3). "Débito" could not be identified. "Paymentsds" is a community SDK organisation, not an aggregator.

**Trade-off against going direct (observations):**

- **Direct M-Pesa** is cheap to start and self-service in the sandbox. Production needs a business account, KYC, a contract and negotiated commissions.
- **Direct e-Mola** needs a contract, IP whitelisting and probably a VPN. It is undocumented in public, has no sandbox you can sign up for yourself, and integrators disagree on basic field formats.
- **Aggregators** cut both providers to one REST and webhook model, and some add idempotency, signed webhooks, refunds and payouts. In return they add about 3 % or more, another counterparty holding the funds, and a different flow: PaySuite redirects to hosted checkout rather than pushing USSD directly.
- **Regulation.** Banco de Moçambique's [PSP licensing requirements](https://www.bancomoc.mz/media/g13mwypr/licenciamento-de-empresas-prestadoras-de-servi%C3%A7os-de-pagamentos.pdf) name "agregadores de pagamento" as a licensed category under Decreto 99/2019 **[1P]**. They set minimum capital at 100,000 MT for pure payment facilitation and 4,000,000 MT for wider activities. A library that merchants use with *their own* provider credentials is not itself an aggregator. A hosted service that collects funds for others would be (inference).

---

## 6. Design-relevant observations

These are observations tied to sources, not a proposal.

### 6.1 Flow differences

- **M-Pesa C2B:** one HTTPS call that blocks through the PIN prompt in sync mode, or a callback to a fixed account-level URL in async mode (§2.7).
- **e-Mola C2B:** one SOAP call that blocks for up to about 60 s in sync mode, or returns `22` followed by a JSON callback in async mode (§3.4).
- On both providers, the sync/async choice is a **provider-side account setting**, not something the caller picks per request.
- Both providers settle B2C synchronously.
- Reversal, B2B and Query Customer Name exist on M-Pesa only. Balance queries exist on e-Mola only. No refund or reversal operation is known for e-Mola.
- A unified status model has to reconcile these:
  - M-Pesa `output_ResponseTransactionStatus`: Completed, Cancelled, Expired, N/A
  - e-Mola `orgResponseCode`: 01, 00, other
  - immediate result codes: INS-0, `0` or `22`

### 6.2 Phone numbers

- **Prefixes:** 82/83 Mcel (now Tmcel), 84/85 Vodacom, 86/87 Movitel. Sources: [Wikipedia](https://en.wikipedia.org/wiki/Telephone_numbers_in_Mozambique), which cites ITU. The 2005 [ITU filing](https://www.itu.int/itudoc/itu-t/number/m/moz/84643_ww9.doc) confirms only 82 (Mcel) and 84 (Vodacom). Later ITU notices adding 83, 85 and 87 were found by search but not retrieved. Wikipedia also lists 88 as Movitel.
- The national significant number is 9 digits for mobiles.
- **Number formats differ by provider:**
  - M-Pesa wants `258` + 9 digits (`258843330333`).
  - e-Mola wants the bare 9 digits (`861234567`).
- All SDKs accept `+258`, `00258`, `258`, a leading `0` or a bare number, and normalise it.
- Mobile number portability in Mozambique was **not researched**. Routing by prefix is a heuristic, which is why pawaPay offers a "predict provider" endpoint.

### 6.3 Currency and amounts

- The currency is MZN. Neither API takes a currency field.
- Amounts are **strings**:
  - M-Pesa accepts whole numbers and appears to accept 2 decimals (`^[1-9][0-9]*(\.[0-9]+)?$`).
  - e-Mola's decimal rules conflict between sources (§3.3).
  - pawaPay documents 2 decimals for Vodacom and none for Movitel deposits.
- Minor-unit integers are the common internal representation (BarberOS `amount_cents`, osvaldogeraldo's cents recipe).
- **Regulatory limits per customer wallet, [Aviso n.º 7/GBM/2024](https://www.bancomoc.mz/media/ripbv1gs/aviso-n-%C2%BA-7-gbm-2024-estabelece-os-limites-transaccion%C3%A1veis-aplic%C3%A1veis-%C3%A0s-institui%C3%A7%C3%B5es-de-moeda-electr%C3%B3nica.pdf) [1P]:**

  | | Level I | Level II | Level III (micro and small businesses) |
  | --- | --- | --- | --- |
  | Maximum balance | 200,000 MT | 500,000 MT | 3,000,000 MT |
  | Daily transfer and withdrawal | 200,000 MT | 500,000 MT | 3,000,000 MT |
  | Annual transfer | 500,000 MT | n/a | n/a |
  | Per transaction | 40,000 MT | 75,000 MT | none listed |

  Medium and large companies and public bodies are exempt. Over-limit payments will fail at the provider, so a library cannot know a customer's limit up front.
- **Aggregator minimums:** 10 MT (NetShop). PaySuite payouts run from 1 to 1,000,000 MT.

### 6.4 References and idempotency

| | M-Pesa | e-Mola |
| --- | --- | --- |
| Merchant references | `input_TransactionReference` (1–20 characters, shown to the customer) and `input_ThirdPartyReference` (unique; duplicates give `INS-10`) | `transId` (unique, ≤ 50 characters; reuse gives `14`) and `refNo` (shown to the customer) |
| Provider IDs | `output_TransactionID` and `output_ConversationID` | `reqeustId` and `gwtransid` |
| Status query key | Transaction ID or Conversation ID | your `transId` |

- Neither provider has an idempotency-key header. Uniqueness of the merchant reference is the only dedup mechanism.
- After a timeout or network error, the documented safe path on both providers is to **query with the same reference before retrying** (osvaldogeraldo README; INS-9/INS-10 semantics). Persist the reference *before* sending.

### 6.5 Error normalisation

- **M-Pesa:**
  - The code arrives as the `INS-*` string in the body, alongside a meaningful HTTP status.
  - Codes are not fully reliable: INS-1 or an empty code can stand for insufficient funds.
- **e-Mola:**
  - There are two numeric layers (gateway and business), sometimes with leading zeros.
  - The gateway layer's meanings are disputed (§3.5).
  - A transport-level success (`<error>0</error>`) can still carry a business failure.
- **Code classes** (from the semantics in §2.6 and §3.5):

  | Class | M-Pesa | e-Mola |
  | --- | --- | --- |
  | Configuration or authentication | INS-2, INS-13, INS-24–26 | 02, 05, 98, gateway login/IP codes |
  | Validation | INS-14, INS-15, INS-17–21, INS-2051 | 06–09, 23 |
  | Customer declined or timed out | INS-5, INS-9 | 11 |
  | Insufficient funds | INS-2006 | none clear |
  | Duplicate | INS-10 | 14 |
  | Pending or async | async immediate response | 22 |
  | Concurrency | none clear | 20 |
  | Transient | INS-16 | 99, gateway 5000/6000 |
  | Unknown outcome | INS-1, INS-23 | 03 |

### 6.6 Timeouts and retries

- M-Pesa's sync C2B server window is **[unknown]**. Community clients use 90–120 s.
- e-Mola sync C2B returns `11` after 60 s **[3P-single]**.
- Each M-Pesa operation is on a different port, and some hosting environments block outbound non-443 ports.
- The e-Mola gateway may sit behind a VPN, which affects where the code can run. Serverless or edge runtimes may not reach it.

### 6.7 Security

- All credentials are long-lived secrets:
  - M-Pesa: the API key, plus the reversal SecurityCredential and InitiatorIdentifier.
  - e-Mola: username, password, `key` and `partnerCode`.
- An M-Pesa bearer token is effectively the API key (§2.3). Everything must run **server-side**.
- The e2Payments example app puts `client_id`/`client_secret` in a Vue front end ([README](https://github.com/Explicador/Mpesa-eMola-e2PaymentsApp)). That is exactly the anti-pattern to avoid.
- Neither provider documents callback signatures. Confirm a callback by querying status, and consider an unguessable callback path or a shared secret, as manchamba does.
- Some community clients disable TLS verification (karson `verify => false`, apirpa `rejectUnauthorized: false`). e-Mola may use plain HTTP inside the VPN.
- SOAP bodies must be XML-escaped. `easymozpay` does not escape them.
- e-Mola access is IP-whitelisted, so egress IPs need to be stable.

### 6.8 Regulatory notes [1P]

- Banco de Moçambique licenses payment service providers under Decreto 99/2019. The categories are e-money institutions, money-transfer institutions and payment aggregators ([BdM requirements PDF](https://www.bancomoc.mz/media/g13mwypr/licenciamento-de-empresas-prestadoras-de-servi%C3%A7os-de-pagamentos.pdf)).
- Wallet limits are set by Aviso 7/GBM/2024 under the AML law, Lei 14/2023.
- Vodacom's merchant KYC is in the checklist above.
- The Electronic Transactions Law and the registration regulation BR_206/2023 are mirrored in awesome-mpesa. They were not read.

### 6.9 Sandbox experiment, 2026-11-29 [observed]

Run with `scripts/mpesa-check-by-reference.mjs` against `api.sandbox.vm.co.mz`, using 1 MT C2B charges confirmed by PIN. There were three runs and two charges, and every request that got an answer gave the same answer each time. That is strong evidence rather than a guarantee.

| Step | Request | HTTP | Code | What came back |
| --- | --- | --- | --- | --- |
| Charge | C2B, new `input_ThirdPartyReference` | 200 | INS-0 | `output_TransactionID` set. **`output_ConversationID` was empty.** The reference was echoed back. About 15 s including PIN entry. |
| Check by our reference | `input_QueryReference` = the charge's ThirdPartyReference | 200 | INS-0 | `output_ResponseTransactionStatus: "Completed"` |
| Check by transaction ID | `input_QueryReference` = `output_TransactionID` | 200 | INS-0 | `Completed` |
| Check a reference never used | `input_QueryReference` = an unused reference | 400 | INS-20 | Description "Missing Reference", empty status |
| Repeat charge, same reference | C2B, reused ThirdPartyReference | 409 | INS-10 | "Duplicate Transaction". Both IDs empty. |

Findings:

- **Checking by our own reference works.** This settles karson's [3P-single] claim in §2.5.
- **A reference M-Pesa has never seen gives INS-20 "Missing Reference"** on a status query, even though §2.6 documents INS-20 as "Not All Parameters Provided". It can only be read as "not found" when the client has sent every parameter.
- **Each status query gets its own `output_ConversationID`**, and the `output_ThirdPartyReference` echoed back is the query's own reference, not the charge's.
- **A reused reference is rejected with 409 INS-10**, and no new charge is made. After an unclear outcome, INS-10 on a retry means "this reference already exists", not that the payment failed.
- **The network can drop.** In the first run, all three lookups failed to connect after about 10 s, and a repeat charge failed in under 1 s, right after a successful charge. A lookup-only run minutes later worked. So did a third full run, with a new charge followed straight away by every lookup, which charged in about 9 s and answered each lookup in 0.3–3 s. The failure is intermittent and its cause is unknown; it may have been a network blip or the WAF.

---

## 7. Open questions and unknowns

1. **Whether M-Pesa production accepts `Origin: *`**, as the sandbox does (§2.3), and whether production requires **IP whitelisting**. Confirm `Origin` on the first production charge; ask Vodacom about whitelisting.
2. **M-Pesa sync C2B server-side timeout**, and whether INS-9 or an `Expired` status is what you get when it expires. This can be measured in the sandbox.
3. **M-Pesa async details:** the exact callback body, the expected reply, retry behaviour and any authentication. Today we have only karson's transcription. Viewing the logged-in `/apis/` pages would settle it.
4. **Query Customer Name:** whether it is generally available in production, and its real response fields (`output_CustomerName` vs `output_FirstName`/`output_SecondName`).
5. **M-Pesa amount decimals** and maximum and minimum amounts at the API level.
6. **The authoritative list of M-Pesa response codes**, and how reliable INS-1 is (#13).
7. **e-Mola everything first-party.** It needs the v1.5 spec from Movitel under contract, or a review of the Scribd copy if the user decides that is acceptable (§8):
   - the `transType` values
   - the `transAmount` format for C2B and B2C
   - the `refNo` rules
   - the gateway error-code meanings
   - callback retries and authentication
   - whether TLS is offered
   - refund or reversal support
   - the UAT test MSISDNs (code `10` "not in white list" hints at a test whitelist)
8. **e-Mola onboarding:** the contract steps, KYC, fees and how to request access. No public Movitel contact for this was found apart from the hotline 861861861.
9. **mKesh (Tmcel):** out of scope here. Aggregators list it, but we found no direct API information.
10. **Number portability** in Mozambique, and therefore how far prefix-based routing can be trusted.
11. The licence categories and status of the aggregators (PaySuite, iMali Way) have not been checked against a Banco de Moçambique register.

---

## 8. Methodology notes and limits

- **Fetched or downloaded and read:**
  - the M-Pesa portal's public pages and the vm.co.mz service page
  - Vodacom's KYC checklist PDF, via the GitHub mirror
  - Banco de Moçambique PDFs
  - the ITU numbering doc (2005)
  - aggregator sites
  - the `easymozpay-sdk` npm tarball, read without executing it
  - the PyPI `mobile-payments` sdist
  - shallow clones of every GitHub repository cited, read at the SHAs below
- **Blocked or unavailable:**
  - Medium articles (403)
  - web.archive.org (blocked for this tool)
  - the M-Pesa `/apis/` pages (login wall)
  - openapiportal.m-pesa.com (JavaScript single-page app)
  - the newer ITU numbering notices (404)
  - emola.co.mz (connection refused)
- **The Scribd copy of the Movitel spec:** we downloaded the public landing page only. The tool environment **denied** fetching the individual page assets, so the full text was not read. Only the page metadata visible on the landing page was used: the title, 18 pages, and keyphrases with page numbers. The document's provenance is an anonymous upload of what implementers describe as a contract-only partner document. Whether to rely on it is the user's call.
- **DNS lookups** for the provider hosts were made on 2026-11-29.

## 9. Sources

**First-party: Vodacom / M-Pesa**
- M-Pesa Developer Portal: https://developer.mpesa.vm.co.mz/
- Getting Started documentation: https://developer.mpesa.vm.co.mz/documentation/
- API catalogue (login wall): https://developer.mpesa.vm.co.mz/apis/
- Vodacom "API aberta do M-Pesa": https://www.vm.co.mz/m-pesa/artigo/api-aberta-do-m-pesa
- Vodacom "Checklist para Pessoas Colectivas" v1.7 (mirror): https://github.com/PauloPhagula/awesome-mpesa/files/13706274/Checklist.para.Pessoas.Colectivas.-.Versao.1.7.-.2022.pdf
- Vodafone M-Pesa OpenAPI portal (other markets, not readable): https://openapiportal.m-pesa.com/api-documentation

**First-party: Movitel**
- https://www.movitel.co.mz/
- https://emola.movitel.co.mz/
- e-Mola Business app: https://apps.apple.com/us/app/e-mola-business/id1568104155

**Regulator and standards**
- Banco de Moçambique, PSP licensing requirements: https://www.bancomoc.mz/media/g13mwypr/licenciamento-de-empresas-prestadoras-de-servi%C3%A7os-de-pagamentos.pdf
- Banco de Moçambique, Aviso n.º 7/GBM/2024: https://www.bancomoc.mz/media/ripbv1gs/aviso-n-%C2%BA-7-gbm-2024-estabelece-os-limites-transaccion%C3%A1veis-aplic%C3%A1veis-%C3%A0s-institui%C3%A7%C3%B5es-de-moeda-electr%C3%B3nica.pdf
- ITU, Mozambique numbering plan (2005): https://www.itu.int/itudoc/itu-t/number/m/moz/84643_ww9.doc
- Wikipedia, Telephone numbers in Mozambique: https://en.wikipedia.org/wiki/Telephone_numbers_in_Mozambique
- Oracle JDK 21 security providers: https://docs.oracle.com/en/java/javase/21/security/oracle-providers.html

**Unofficial copy of the e-Mola specification**
- "MOVITEL USSD PUSH API SPECIFIACTION v1.5" on Scribd (metadata only): https://www.scribd.com/document/834105718/MOVITEL-USSD-PUSH-API-SPECIFIACTION-v1-5

**Reference libraries (code read)**
- nielsero/mpesa-sdk @4b23e0117548: https://github.com/nielsero/mpesa-sdk
- easymozpay-sdk 1.0.7 tarball: https://registry.npmjs.org/easymozpay-sdk/-/easymozpay-sdk-1.0.7.tgz (https://www.npmjs.com/package/easymozpay-sdk)
- paymentsds/mpesa-js-sdk @91c7254a740a: https://github.com/paymentsds/mpesa-js-sdk
- paymentsds/mpesa-php-sdk: https://github.com/paymentsds/mpesa-php-sdk
- paymentsds/mpesa-python-sdk: https://github.com/paymentsds/mpesa-python-sdk
- karson/mpesa-php-sdk @c4932ea8685f: https://github.com/karson/mpesa-php-sdk
- abdulmueid/mpesa-php-api @de6b7bfb3a37: https://github.com/abdulmueid/mpesa-php-api (issues #1, #13)
- thatfiredev/mpesa-node-api: https://github.com/thatfiredev/mpesa-node-api
- ivanruby/mpesa-mz-nodejs-lib @3a7b74498b17: https://github.com/ivanruby/mpesa-mz-nodejs-lib
- GraHms/mpesa-rust-sdk @d829b91fa7de: https://github.com/GraHms/mpesa-rust-sdk
- realdm/mpesasdk: https://github.com/realdm/mpesasdk
- PyPI mobile-payments 0.1.2 (Vodafone portal SDK copy): https://pypi.org/project/mobile-payments
- PauloPhagula/awesome-mpesa @67ef2f4bc687: https://github.com/PauloPhagula/awesome-mpesa
- yannickRafael/go-emola @76c9330851ab: https://github.com/yannickRafael/go-emola
- osvaldogeraldo/emola_sdk @8da4e7894d18: https://github.com/osvaldogeraldo/emola_sdk
- bluteki/emola-sdk @4752a6b2721c: https://github.com/bluteki/emola-sdk
- TECHSOLUTIONS-PROJECTS/mobile-wallet-sdk @01d469b32cbc: https://github.com/TECHSOLUTIONS-PROJECTS/mobile-wallet-sdk
- edmundokutuzov333/BarberOS @aa8bc2d1b3b2 (`supabase/functions/_shared/payment-providers.ts`): https://github.com/edmundokutuzov333/BarberOS
- kmuerembe/manchamba-digital-hub @8751fef5099d: https://github.com/kmuerembe/manchamba-digital-hub
- afonsoDomingos/apirpa @16bacb0fa33e (`src/api/emola/`): https://github.com/afonsoDomingos/apirpa
- Explicador/Mpesa-eMola-e2PaymentsApp: https://github.com/Explicador/Mpesa-eMola-e2PaymentsApp
- GitHub issues: paymentsds/mpesa-js-sdk#44, paymentsds/mpesa-php-sdk#20 and #21

**Aggregators**
- PaySuite: https://paysuite.co.mz/en/ and https://paysuite.tech/docs
- iMali Way: https://www.imaliway.co.mz/
- e2Payments: https://e2payments.explicador.co.mz/
- NetShop: https://www.netshop.co.mz/produtos/gateway-api
- pawaPay providers: https://docs.pawapay.io/v2/docs/providers
- pawaPay licence coverage: https://thepaypers.com/payments/news/pawapay-secures-payment-service-provider-licence-in-mozambique and https://tech-ish.com/2026/10/08/pawapay-gets-a-bank-of-mozambique-licence-to-sign-up-merchants-directly/
- ZumboPay: https://zumbopay.com/pagamentos/metodos-pagamento
- dLocal Mozambique payouts: https://docs.dlocal.com/docs/mozambique-payouts-v3
