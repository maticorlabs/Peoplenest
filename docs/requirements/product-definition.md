# Product definition: Peoplenest

## Vision

HR without a portal: an employee writes a WhatsApp message, the errand is done, and the people responsible keep a clean, complete record in one simple application that belongs to the company.

## Personas

| Persona | Situation | Needs |
|---|---|---|
| **Field employee** | On the road or on a shop floor, phone only, no company e-mail | Check in, ask for leave, see balance and payslip in under a minute |
| **Team manager** | 5 to 15 people, busy, seldom at a desk | Approve or reject by reply, see who is away |
| **HR officer** | Often alone, today with spreadsheets | Records, onboarding, leave, monthly payroll, fewer repeated questions |
| **Owner / administrator** | Not technical, cares about cost and confidentiality | Easy start, clear roles, backups, proof of who changed what |

## Value proposition

1. **WhatsApp completes errands**, including approvals, instead of only answering questions.
2. **One set of rules**: WhatsApp and the web application use the same functions, permissions and balances.
3. **Complete without add-ons**: records, recruitment, onboarding, leave, attendance, payroll basics, expenses, help desk, reviews, reports.
4. **The data stays with the company**: one program and one folder on its own PC or server.
5. **Trial in minutes** with demo data and a WhatsApp simulator.

## Success measures

| Measure | Target |
|---|---|
| First start to signed-in administrator | under 5 minutes, without technical help |
| Leave request in WhatsApp | at most 6 messages from the employee; one line for people who know the command |
| Approval by a manager | one reply |
| Payroll for 50 employees | calculated in under 5 seconds, each amount explained |
| Access to somebody else's personal data without the right to it | zero cases in the automated permission tests |
| WhatsApp messages per command | one reply, because each is charged |

These are design targets; the company measures the real use itself.

## MVP scope

- **Foundation**: first-start set-up, sign-in, four roles, invitation and reset links, audit log, company settings, encrypted secrets, backups, demo data.
- **People**: employees, departments, positions, documents, status, search, CSV, organisation chart.
- **Joining and leaving**: candidates, conversion to employee, checklists from templates, tasks.
- **Time**: leave with entitlements, carry over, half days, holidays, approvals and calendar; attendance with corrections and timesheet.
- **Money**: salary components, monthly payroll with lock, payslips, expenses.
- **Communication**: announcements, help desk, notifications.
- **Development**: goals and reviews.
- **Reports**: headcount, leave, attendance, payroll cost, expenses.
- **WhatsApp**: Cloud API webhook and sending, phone linking, all commands, manager approvals, simulator, optional Claude understanding.
- **App**: installable on phone and desktop.

## Deliberately excluded

- Statutory tax tables, official filings and bank files: they differ by country and a wrong promise would do harm. Deductions are configurable instead.
- Several companies per installation, single sign-on, native store apps, biometric devices, shift planning, public careers page, other messengers, further languages.
- Decisions by artificial intelligence. Claude may only translate a sentence into one of the known commands.

## Product risks

| Risk | Answer |
|---|---|
| WhatsApp set-up is laborious | Step-by-step guide, connection test, simulator, full web self-service |
| Phone is lost or passed on | Payslip only after confirming and as a short-lived one-time link; HR or the employee can unlink at once |
| Payroll is taken for legally correct | Notice on every payroll run and payslip |
