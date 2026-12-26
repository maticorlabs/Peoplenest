# Solution architecture: Peoplenest

## Overview

One Node.js process serves the web application, the API and the WhatsApp webhook, and keeps all data in one SQLite file. All business rules live in domain services. The web API and the WhatsApp dialogue are two thin doors to the same services, so permissions and calculations cannot differ.

```
Browser / installed app --HTTPS--> http layer --\
                                                  >-- domain services -- core (db, policy, audit, money, dates)
WhatsApp Cloud API ----webhook---> whatsapp layer/        |
Simulator (administrator) --------> same path             v
                                     outbox --> graph.facebook.com        data folder: peoplenest.db, master.key, backups/
```

## Components and responsibilities

| Component | Responsibility | Does not |
|---|---|---|
| `core` | database, migrations, transactions, clock, time zone, money, encryption, validation, errors, CSV, policy, audit | know HTTP or WhatsApp |
| `domain` | one service per area: accounts, people, recruitment, tasks, leave, attendance, payroll, expenses, communication, performance, reports, notifications, backup, demo data, settings | read requests or build texts for channels |
| `http` | routing, sessions, CSRF, limits, headers, static files, JSON | contain business rules |
| `whatsapp` | signature, reception, identity, dialogue, texts, outbox, API client, Claude interpreter | write business tables directly |
| `public` | user interface | decide on permissions; it only hides what the server refuses anyway |

## Directory layout under `source/`

```
package.json  start.cmd  stop.cmd  README.md
bin/          server.js (start), restore.js (restore without the web), open.js (used by start.cmd)
src/app.js    builds the application from configuration, clock and fetch function
src/core/     src/domain/     src/http/     src/whatsapp/texts/en.js
public/       index.html, css, js/views, manifest, service worker, icons
test/         unit/ integration/ api/ e2e/ helpers/
```

## Actor and policy

Every service call receives an `actor`: user, employee, role, channel. `core/policy.js` is the only place that answers "may this actor see or do this to that employee". Levels for an employee record: `full` (HR, administrator), `team` (anybody above in the reporting line), `self`, `none`. `none` leads to "not found". Field lists per level are allow-lists.

## API contracts

- Prefix `/api`, JSON in UTF-8. Success: `200` with an object, or `201` with `{ "id": … }`. Error: `{ "error": { "code", "message", "fields"? } }`.
- Status codes: 400 invalid input, 401 not signed in, 403 not allowed or CSRF, 404 not found or not visible, 409 conflict with the present state, 413 too large, 429 locked, 500 internal error with reference number.
- Reading with GET; changes with POST, PATCH, DELETE and header `X-CSRF-Token`.
- Files are sent as the raw request body with the name in the query; no multipart parser is needed.
- Unknown fields are refused with 400.

| Area | Paths |
|---|---|
| Set-up, session | `/api/setup`, `/api/session`, `/api/password`, `/api/invitations/:token` |
| People | `/api/employees`, `/api/employees/:id`, `/documents`, `/salary`, `/account`, `/api/departments`, `/api/positions`, `/api/orgchart`, `/api/import` |
| Joining, leaving | `/api/candidates`, `/api/templates`, `/api/checklists`, `/api/tasks` |
| Time | `/api/leave/…`, `/api/holidays`, `/api/attendance/…` |
| Money | `/api/components`, `/api/payroll/runs`, `/api/payslips`, `/api/expenses` |
| Communication | `/api/announcements`, `/api/tickets`, `/api/notifications` |
| Development, reports | `/api/goals`, `/api/reviews`, `/api/reports/:name` |
| Administration | `/api/settings`, `/api/audit`, `/api/backups`, `/api/demo`, `/api/whatsapp/…`, `/api/simulator` |
| Public | `GET/POST /webhook/whatsapp`, `GET/POST /p/:token` (payslip link), `GET /healthz` |

The detailed list follows in the API design.

## Main data flows

1. **WhatsApp message**: check signature over the raw bytes; store each message with its unique id in one transaction; answer 200; a worker handles messages of one person in order: identify, late-message rule, dialogue or command, service call, reply into the outbox. State change, reply and "processed" are committed together, therefore a repeated delivery or a crash causes neither a double nor a lost booking.
2. **Free text**: only if no rule matches and Claude is on. The request to Claude happens outside any transaction; its answer is validated again and handled as a proposed command that needs a "yes".
3. **Sending**: the outbox worker takes due messages per recipient in order, sends, stores the WhatsApp id; retries after 5 s, 30 s, 2 min, 10 min and 1 h; permanent errors are shown to the administrator. Delivery notices update the status.
4. **Leave to payroll**: approved unpaid leave reduces the base salary and prorated components by working days; approving a payroll run locks the month for these data.

## Error handling

- Services throw `AppError(code, status, message, fields)`; anything else becomes 500 with a reference number and a log entry. No stack or SQL reaches the client.
- WhatsApp: a refused command produces the same understandable message as the web; an unexpected error produces "Something went wrong, nothing was saved".
- Start: a database that is newer than the program or damaged stops the start with an explanation.

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | port | 4310 |
| `PEOPLENEST_DATA` | data folder, created on first start | `data` beside `source` files |
| `PEOPLENEST_KEY` | master key as 64 hexadecimal characters instead of the key file | file `master.key` |
| `PEOPLENEST_HOST` | listening address | 127.0.0.1 |

Everything else is edited in the web application and stored in the database, secrets encrypted.

## Observability

One JSON line per event on standard output: time, level, event, duration, status, reference. No message texts, numbers, names, tokens or query strings. `/healthz` reports only that database and process work. The administration page shows the state of webhook, outbox, last backup and failed messages.

## Trade-offs

| Decision | Gain | Price |
|---|---|---|
| Single process with synchronous SQLite | no races, simple operation | no horizontal scaling; long calculations block briefly |
| Documents in the database | consistent backup | larger file |
| Plain front end | no build, few dependencies | more own code |
| Rights follow the organisation chart | no double maintenance of manager roles | a wrong manager entry gives wrong rights; changes are audited |
| Secrets key outside of backups | a stolen backup reveals no service tokens | tokens must be entered again after moving to another PC |
| WhatsApp message handled after answering 200 | no time-outs at Meta | own queue table necessary |
