# Database design: Peoplenest

SQLite through `node:sqlite`, one file `peoplenest.db`, journal mode WAL, foreign keys on, `STRICT` tables. The process is the only writer.

## Conventions

- `id INTEGER PRIMARY KEY`; points in time are UTC milliseconds (INTEGER); calendar dates are `YYYY-MM-DD` text in the company's time zone; months are `YYYY-MM`.
- Money is INTEGER in minor units. Percentages are INTEGER hundredths of a percent. Leave is INTEGER in half days. Working time is INTEGER minutes.
- Fixed value lists have CHECK constraints. Names of departments, positions, components and sign-in names are unique without regard to case.
- The state of employment (upcoming, active, left) is derived from `hire_date`, `last_day` and today, never stored, so it cannot become outdated.

## Tables

| Table | Important columns and constraints |
|---|---|
| `settings` | `key` PK, `value` JSON |
| `secrets` | `name` PK, `value` BLOB encrypted with AES-256-GCM, `updated_at` |
| `departments`, `positions` | `name` UNIQUE NOCASE |
| `employees` | `number` UNIQUE, names, contact, birth date, address, emergency contact, national id, bank account, `department_id`, `position_id`, `manager_id` -> employees, `employment_type`, `weekly_minutes`, `hire_date`, `last_day`, `probation_until`; CHECK `last_day >= hire_date`, `manager_id <> id` |
| `users` | `employee_id` UNIQUE, `login` UNIQUE, `password_hash`, `role` in employee, hr, admin, `active`, `failed_attempts`, `locked_until` |
| `sessions` | `token_hash` PK, `user_id`, `csrf`, `expires_at`, `last_seen_at` |
| `access_links` | `token_hash` UNIQUE, `user_id`, `purpose`, `expires_at`, `used_at` |
| `audit_log` | `at`, actor id and name, `channel`, `action`, `entity`, `entity_id`, `employee_id`, `changes` JSON; triggers refuse UPDATE and DELETE |
| `documents` | exactly one of `employee_id`, `candidate_id`, `expense_id` (CHECK); `name`, `mime`, `size`, `content` BLOB, `visible_to_employee` |
| `candidates`, `candidate_notes` | `stage` in new, interview, offer, hired, rejected; `employee_id` UNIQUE after conversion |
| `checklist_templates`, `template_items` | `kind` onboarding or offboarding; `owner_role`, `offset_days` |
| `checklists`, `tasks` | `employee_id` concerned, `assignee_id` (empty means HR), `due_date`, `done_at`, `done_by` |
| `leave_types` | `paid`, `tracks_balance`, `entitlement`, `carry_max`, `active` |
| `leave_entitlements` | PK (`employee_id`, `type_id`, `year`), `entitled` as a copy of the type's value at that time |
| `leave_carry_limits` | PK (`type_id`, `year`), `carry_max` of a finished leave year; written when the limit of the type changes (migration 3) |
| `work_times` | PK (`employee_id`, `valid_from`), `weekly_minutes`: history of the agreed weekly time (migration 2) |
| `leave_adjustments` | `half_days`, `reason` required |
| `holidays` | `date` UNIQUE, `name` |
| `leave_requests` | dates, `start_slot`, `end_slot` (half-day numbers for the overlap check), `half_days`, `status` in pending, approved, rejected, cancelled, decision fields |
| `leave_request_years` | PK (`request_id`, `year`), `half_days` |
| `attendance` | `work_date`, `check_in`, `check_out`, `forgotten`, `source`; CHECK `check_out > check_in`; partial UNIQUE index: one running entry per employee |
| `attendance_corrections` | wanted times, `reason`, `status`, decision fields |
| `salaries` | `basis` monthly or hourly, `amount`, `valid_from`; UNIQUE (`employee_id`, `valid_from`) |
| `pay_components`, `employee_components` | `kind` earning or deduction, `calc` fixed, percent_base, percent_gross, overtime_hour; individual value optional |
| `payroll_runs` | `month` UNIQUE, `status` draft or approved |
| `payroll_extras` | single lines added by HR to a draft |
| `payslips`, `payslip_lines` | UNIQUE (`run_id`, `employee_id`); copy of name, number, position; `gross`, `deductions`, `net`; each line with label, explanation, amount |
| `expenses` | `amount > 0`, `status` in pending, approved, rejected, cancelled, paid |
| `announcements`, `announcement_reads` | optional `department_id` |
| `tickets`, `ticket_messages` | `status` in open, answered, closed |
| `goals`, `review_cycles`, `reviews` | `progress` 0 to 100, `rating` 1 to 5; UNIQUE (`cycle_id`, `employee_id`) |
| `notifications` | `employee_id`, `kind`, `text`, `link`, `read_at` |
| `wa_links` | PK (`employee_id`, `channel`), `channel` whatsapp or simulator, `wa_user_id` UNIQUE, `phone` UNIQUE, `last_inbound_at` |
| `wa_link_codes`, `wa_code_attempts` | hash of the code, expiry; attempts per sender |
| `wa_inbound` | `wa_message_id` **UNIQUE** (single processing), text, type, `status` received, done, ignored, failed |
| `wa_dialogs` | PK (`employee_id`, `channel`), `state` JSON, `expires_at` |
| `wa_outbox` | recipient, `body` or `template`, `status` queued, sent, delivered, read, failed, skipped; `attempts`, `next_at`, `wa_message_id` |
| `payslip_links` | `token_hash` PK, `payslip_id`, `expires_at`, `used_at` |
| `demo_records` | PK (`table_name`, `record_id`): what demo data has created |

## Relations and deletion

- Employees are not deleted in normal use; they get a last day. Only demo people are removed, and their dependent rows follow by `ON DELETE CASCADE`.
- Departments and positions in use are protected by the service and by the foreign key.
- `audit_log` has no foreign keys, so entries outlive the objects.

## Indexes

Besides unique keys: `employees(manager_id)`, `employees(department_id)`, `leave_requests(employee_id, status)`, `leave_requests(start_date, end_date)`, `attendance(employee_id, work_date)`, `tasks(assignee_id, done_at)`, `tasks(employee_id)`, `documents` per owner, `notifications(employee_id, read_at)`, `wa_outbox(status, next_at)`, `wa_outbox(wa_message_id)`, `audit_log(at)`, `audit_log(employee_id)`, `sessions(user_id)`.

## Consistency

Every service method that writes runs in `BEGIN IMMEDIATE … COMMIT`; nested calls join the running transaction. Decisions use conditional updates (`… WHERE id = ? AND status = 'pending'`) and check the number of changed rows.

## Migrations

`PRAGMA user_version` holds the schema version, `PRAGMA application_id` marks the file as a Peoplenest database. Migrations are numbered functions that run in ascending order, each in its own transaction; before the first migration of an existing file a backup copy is written. A file with a higher version is not opened. Restoring an older backup runs the missing migrations.

## Retention

A daily job deletes expired sessions, links and codes, texts of WhatsApp messages older than 30 days (the message ids remain), and read notifications older than 180 days.
