# Technology evaluation: Peoplenest

Criteria: maintainability, licence, cost, security, scalability for one company with up to 500 people, and operation by a non-technical owner on one PC. Everything selected runs without paid services on Node.js 24, npm and Microsoft Edge.

## Decisions

| Area | Options | Selected | Reason |
|---|---|---|---|
| Backend | Node.js `node:http` with own small router; Express; Fastify; NestJS | **Node.js 24, `node:http`, own router** | About 40 packages less than with Express; full control over raw webhook bytes, limits and headers. The router stays under 200 lines and is tested |
| Language | JavaScript modules; TypeScript | **JavaScript (ES modules) with JSDoc** | No build step, start by double click; the price is less compile-time checking, balanced by strict input validation and tests |
| Database | `node:sqlite`; better-sqlite3; PostgreSQL | **`node:sqlite`** | Built in, no compiler, one file to back up. Synchronous transactions exclude races inside the single process. Status in Node 24 is "release candidate" (https://nodejs.org/docs/latest-v24.x/api/sqlite.html), therefore access is wrapped in one module |
| Documents | folder on disk; inside the database | **Inside the database**, 10 MB per file | One consistent backup, no path traversal. Enough for the intended size |
| Frontend | React with Vite; Vue; plain modules | **Plain JavaScript modules and CSS** | No build and no dependency tree; text is inserted only as text nodes through one helper, which prevents stored scripts. More handwork for forms is accepted |
| App on phone and desktop | Electron, React Native, installable web app | **Installable web app** | One code base, no stores |
| Passwords | scrypt built in; argon2; bcrypt | **`node:crypto` scrypt** | Required by the scope, no native dependency |
| WhatsApp | Cloud API directly; intermediary; unofficial libraries that automate WhatsApp Web | **Cloud API directly with `fetch`** | Official, no additional vendor; unofficial libraries break the terms and may lead to a blocked number |
| Free text | own rules only; Claude optional | **Own rules first, Claude optional** through the official `@anthropic-ai/sdk` (MIT) | Works fully without a key; a structured answer limits the model to known commands |
| Unit, integration and API tests | `node:test`; Vitest; Jest | **`node:test`** | Built in |
| End-to-end tests | Playwright test runner; `playwright-core` | **`playwright-core` (Apache-2.0) with installed Edge** | Small, no browser download, development only |
| Packaging | installer; container; npm project with start.cmd | **npm project with `start.cmd` and `stop.cmd`** | Works on the given PC without administrator rights; a server can run `npm start` behind a reverse proxy |

## WhatsApp facts that shape the design

- Sending: `POST https://graph.facebook.com/<version>/<phone number id>/messages`; text up to 4,096 characters (https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages.md).
- Signature: `X-Hub-Signature-256` is an HMAC-SHA256 of the raw body with the app secret (https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint.md).
- Failed deliveries are repeated for up to 7 days, so duplicates and late messages must be expected (https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview.md).
- **People can hide their number.** With a WhatsApp user name the number can be missing in the webhook; the stable key is the business-scoped user id, and replies then go to `recipient` instead of `to` (https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids.md). A link therefore stores this id and, if known, the number.
- Newest listed interface version on the research day: v26.0 (https://developers.facebook.com/docs/graph-api/changelog/versions/). The version is a setting.

## Runtime dependencies

Exactly one: `@anthropic-ai/sdk`. It is loaded only when Claude is switched on.

## Scalability and limits

One process and one database file serve several hundred employees. Several server instances at once are not supported. If this is ever needed, the data access inside the modules has to move to PostgreSQL; business rules and interface remain.

## Security consequences

Few packages reduce supply-chain risk. The own router makes us responsible for size limits, headers and time-outs; these are requirements NFR-1 and are covered by API tests.
