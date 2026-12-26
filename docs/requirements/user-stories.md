# User stories: Peoplenest 1.0

"Approver" means the employee's manager, anybody above that manager in the reporting line, HR or an administrator. "Team" means all direct and indirect reports. A manager is a person with at least one report; the right follows the organisation chart.

## Set-up and access

**US-1 First start.** As an owner I want to set up the company myself.
- Given an empty data folder, when I open the application on the PC on which it runs, then I am asked for company, country settings (currency, time zone, working days) and my own sign-in, and am signed in as administrator afterwards.
- Given an administrator exists, when somebody calls the set-up again, then it is refused.
- Given the set-up is reached through a public address, then it is refused.

**US-2 Sign in.** As a user I want a secure sign-in.
- Given five wrong passwords in a row, when a sixth attempt follows within 15 minutes, then it is refused even with the right password, and the message does not tell whether the account exists.
- Given I change my password, then all my other sessions end.

**US-3 Invitation and reset.** As HR I want to invite an employee without knowing the password.
- Given an employee without an account, when I create an invitation, then I get a link that works once and for 7 days.
- Given I am HR, when I try to create a reset link for an administrator or another HR person, then it is refused.

**US-4 Roles.** As an administrator I want to give roles.
- Given I am HR, when I send a role in any request, then no role changes.
- Given I am the last administrator, when I try to lower my role or deactivate myself, then it is refused.

## People

**US-5 Employee record.** As HR I want to keep records with personal and job data, status, manager, department and position.
- Given a manager selection that would make a person their own superior through any chain, then it is refused with an explanation.
- Given I am a manager, when I open a team member, then I see job and contact data but no salary, bank data, birth date, home address or documents; another person's record is "not found".
- Given I am an employee, then I may change only my own phone, address and emergency contact.

**US-6 Documents.** As HR I want to store documents and decide whether the employee sees them.
- Given a file whose content does not match an allowed type or that exceeds 10 MB, then it is refused.

**US-7 CSV.** As HR I want to import and export people.
- Given a file with errors, when I preview it, then I see each error with its row number and nothing is saved; the import saves all rows or none.
- Given a cell that begins with `=`, `+`, `-` or `@`, when I export, then it is not executable as a formula.

**US-8 Organisation chart.** As an employee I want to see who reports to whom, with names and positions only.

## Joining and leaving

**US-9 Candidates.** As HR I want to move candidates through the stages new, interview, offer, hired, rejected.
- Given a candidate in the stage offer, when I convert them with a start date, then an employee with the same data and the onboarding checklist are created exactly once.

**US-10 Checklists.** As HR I want templates whose items have an owner (employee, manager, HR) and a due date relative to the first or last day.
- Given a task assigned to me, when I mark it done in the web or in WhatsApp, then the progress changes for HR.

**US-11 Leaving.** As HR I want to enter the last working day.
- Given the day after the last working day, when the person signs in or writes in WhatsApp, then access is refused and the phone is unlinked.

## Time

**US-12 Leave request.** As an employee I want to apply for leave including half days.
- Given a request from Friday to Monday with a holiday on Monday, then 1 day is deducted.
- Given a request across the end of the leave year, then each year is charged with its own days.
- Given too little balance for a type with balance, or an overlap with an existing request, then it is refused with the numbers or dates.

**US-13 Leave decision.** As an approver I want to approve or reject with a reason.
- Given my own request, then I cannot decide it. Only when no other active person could decide may an administrator do so, and the audit log says "self-approved".
- Given two approvers decide at the same time, then the first decision counts and the second person is told so.

**US-14 Balance and carry over.** Unused days up to the type's limit are carried into the next leave year; HR can correct a balance with a reason.

**US-15 Calendar.** Employees see who of their department is away, without type or reason; approvers and HR see the type.

**US-16 Attendance.** As an employee I want to check in and out.
- Given I am checked in, when I check in again, then nothing is booked and I see since when I am checked in.
- Given a check-in at 22:00, when I check out at 06:00, then 8 hours count for the first day.
- Given a forgotten check-out, when I send a correction, then it counts only after approval.

## Money

**US-17 Salary.** As HR I want salaries with a start date and components (fixed, percentage, per overtime hour).
- Given I am HR, then I cannot change my own salary.

**US-18 Payroll.** As HR I want to calculate a month.
- Given a monthly salary of 3,000.00, 20 working days and 2 days of unpaid leave, then 300.00 is deducted.
- Given a month is approved, then payslips, salary, attendance and unpaid leave of this month cannot be changed any more; corrections are lines in the next month.

**US-19 Payslip.** As an employee I want to open and print my own approved payslips, and only those.

**US-20 Expenses.** As an employee I want to submit an expense with a receipt and see whether it was approved and paid.

## Communication and development

**US-21 Announcements.** HR publishes to everybody or one department, optionally also by WhatsApp.

**US-22 Help desk.** Questions are visible only to the person who asked and to HR; answers are notified.

**US-23 Goals and reviews.** The employee writes a self-assessment, the manager an assessment with a rating; the employee sees the manager's text only after it has been shared.

**US-24 Reports.** HR sees headcount, leave, attendance, payroll cost and expenses and exports them as CSV.

## WhatsApp

**US-25 Link phone.** Given a code shown in my signed-in web session, when I send `link CODE` within 10 minutes, then the phone is linked. Given an unknown number sends anything else or a wrong code, then there is no answer at all.

**US-26 Commands.** Given a linked phone, when I write "balance", "apply leave", "check in", "check out", "payslip", "holidays", "my tasks", "ask HR", "expense" or "help", then I receive one reply that does it or asks for the next detail with a numbered menu.
- Given a dialogue in which I gave the details step by step, then nothing is booked before I confirm. Complete, unambiguous commands such as "check in" or "approve L12" are carried out at once.
- Given the same message is delivered twice, then it is booked once.

**US-27 Approve by reply.** Given a notice with reference L12, when I reply "approve L12" or "reject L12 reason", then the request is decided and the employee informed; for a request outside my team the reply is "not found".

**US-28 Payslip link.** The link works once, for 10 minutes, and only after I confirmed.

**US-29 Simulator.** As an administrator I want to write as myself or as a demo person and see all replies. Real colleagues cannot be impersonated.

**US-30 Free text.** Given Claude is switched on, when a sentence matches no command, then Claude may choose one known command; everything that changes data is shown for confirmation.

## Operation

**US-31 Backup.** As an administrator I want daily copies, a download and a restore that first saves the present state.

**US-32 Audit.** As an administrator I want to see who changed what and when, without passwords, tokens or codes.

## Business workflows

1. **Hire**: candidate, offer, conversion, checklist, invitation, phone linked, first check-in.
2. **Absence**: request, notice to manager, decision, notice to employee, calendar, payroll.
3. **Month end**: open corrections decided, payroll draft, warnings checked, single lines added, approval, notice of payslips.
4. **Leave the company**: last day, offboarding checklist, final payroll, access ends.

## Edge cases

- Manager without a superior, or manager absent: HR can decide.
- Leave that consists only of holidays or weekends: refused with the reason.
- Clock change: hours are calculated from exact points in time.
- Holiday added later: open and approved requests that are not in an approved payroll month are recalculated.
- WhatsApp message arrives more than 15 minutes late: not carried out; the person is asked to repeat it.
- WhatsApp not reachable: replies wait and are repeated; the web application keeps working.
- 24-hour window closed: template if configured, otherwise only the notice in the web application.
