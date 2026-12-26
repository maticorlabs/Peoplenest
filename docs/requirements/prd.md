# Product Requirements Document: Peoplenest 1.0

## Goals

1. An employee completes everyday HR errands in WhatsApp without opening another program.
2. A manager decides on requests by replying to a message.
3. HR runs the complete employee life cycle in one web application: applicant, joining, employment, payroll, leaving.
4. A non-technical owner installs, starts, backs up and tries out the product alone.
5. Personal data and salaries are visible only to those who are entitled to see them, regardless of the channel.

## Features and priority

| Id | Feature | Priority |
|---|---|---|
| F01 | First-start set-up of company and first administrator; optional demo data marked as such | must |
| F02 | Sign-in with scrypt, sessions, lockout, CSRF protection; invitation and reset links | must |
| F03 | Roles administrator, HR, manager, employee, checked on the server for every access | must |
| F04 | Audit log of changes to personal data, roles, salaries, settings and approvals | must |
| F05 | Employee records with personal, job and emergency data, departments, positions, manager, status, search | must |
| F06 | Employee documents with safe upload and download | must |
| F07 | CSV import with preview and row errors; CSV export | must |
| F08 | Organisation chart | must |
| F09 | Candidates by stage, notes, CV file, conversion into an employee | must |
| F10 | Checklists from templates for joining and leaving, tasks with owner and due date | must |
| F11 | Leave types, yearly entitlements, carry over, balances, half days, holidays, requests, approval, cancellation, calendar | must |
| F12 | Attendance: check in and out, correction requests, monthly timesheet | must |
| F13 | Payroll: components, monthly calculation, approval with lock, payslips as printable pages | must |
| F14 | Expense claims with receipt, approval, payment mark | must |
| F15 | Announcements and help desk questions with answers | must |
| F16 | Goals and simple review cycles | should |
| F17 | Reports with CSV export | must |
| F18 | WhatsApp Cloud API: signed webhook, single processing, sending with retries, delivery status | must |
| F19 | Phone linking with one-time code; unknown numbers learn nothing | must |
| F20 | WhatsApp commands for employees and approvals for managers, numbered menus; step-by-step entries are confirmed before they are saved, complete commands such as "check in" or "approve L12" run at once | must |
| F21 | WhatsApp simulator for administrators | must |
| F22 | Claude as optional interpreter for free text, limited to the fixed commands | should |
| F23 | Notifications in the web application and through WhatsApp, WhatsApp part can be switched off | must |
| F24 | Encrypted secrets, backup, download and restore of a backup | must |
| F25 | Installable web app, responsive, light and dark, accessible | must |
| F26 | Texts of the WhatsApp dialogue in one separate file per language | must |
| F27 | Additional languages; interactive WhatsApp buttons; shift planning; calendar feed | could, later |

## MVP

The MVP is release 1.0 and contains all features F01 to F26. The most valuable path is: set up company, add employees, link a phone, apply for leave in WhatsApp, manager approves by reply, payroll respects unpaid leave, employee opens the payslip through WhatsApp.

## Roadmap

| Release | Content |
|---|---|
| 1.0 | F01 to F26 |
| 1.1 | Second language, WhatsApp list and button messages, calendar subscription |
| 1.2 | Shift planning, scheduled off-site backup, country templates for payroll components |
| 2.0 | Single sign-on, interface for accounting software |

The roadmap after 1.0 is a proposal; the owner decides.

## Dependencies

- Node.js 24 with `node:sqlite`; Microsoft Edge only for the end-to-end tests.
- For real WhatsApp use: a Meta business account with a WhatsApp phone number, access token, app secret, payment method, and a public HTTPS address that leads to the webhook. The company provides these.
- Optional: an Anthropic API key for free text.
- Meta's rules: free-form messages only within 24 hours after the person's last message; otherwise an approved template.

## Risks

| Risk | Effect | Measure |
|---|---|---|
| Wrong person sees salary or health-related data | severe | Central permission rules used by web and WhatsApp, tests for each role, leave reason visible only to approver and HR |
| Somebody links another person's phone or guesses codes | severe | Code only for the signed-in person, short validity, few attempts, one number per employee, notice on linking |
| Duplicate or repeated webhook deliveries | wrong bookings | Signature check, unique message id stored in the same transaction |
| Calculation errors in leave or payroll | loss of trust | Whole minor units, fixed rounding, tests with calculated examples, preview before approval |
| Meta changes prices or interface version | cost, failure | Version configurable, one reply per command, error shown to the administrator |
| Loss of the PC | data loss | Daily automatic backup, download, documented restore |

## Release criteria

1. All must features work in the web application and, where applicable, in the simulator.
2. Every automated test passes: unit, integration, API and end to end in Microsoft Edge.
3. No open defect of critical or high severity; `npm audit` reports no high or critical vulnerability.
4. A new installation starts with an empty data folder and leads to the first administrator.
5. A backup taken from a filled installation can be restored and used.
6. Documentation describes start, daily use, WhatsApp connection, app installation, backup and limits, and states clearly that the live WhatsApp and Anthropic services were not tested.
