// Numbered schema changes. Published entries are never edited; a change is a new entry.
export const APPLICATION_ID = 0x504e5354;

const PENDING_DECISION = `
  decided_by INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  decided_at INTEGER,
  decision_note TEXT`;

const first = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE secrets (name TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL) STRICT;

CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;
CREATE TABLE positions (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;

CREATE TABLE employees (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE COLLATE NOCASE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  work_email TEXT, personal_email TEXT, phone TEXT,
  birth_date TEXT, address TEXT,
  emergency_name TEXT, emergency_phone TEXT,
  national_id TEXT, bank_account TEXT,
  department_id INTEGER REFERENCES departments(id),
  position_id INTEGER REFERENCES positions(id),
  manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  employment_type TEXT NOT NULL CHECK (employment_type IN ('full_time','part_time','temporary','intern')),
  weekly_minutes INTEGER NOT NULL CHECK (weekly_minutes BETWEEN 0 AND 10080),
  hire_date TEXT NOT NULL,
  last_day TEXT,
  probation_until TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (last_day IS NULL OR last_day >= hire_date),
  CHECK (manager_id IS NULL OR manager_id <> id)
) STRICT;
CREATE INDEX employees_manager ON employees(manager_id);
CREATE INDEX employees_department ON employees(department_id);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('employee','hr','admin')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE access_links (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite','reset')),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_user_id INTEGER,
  actor_name TEXT NOT NULL,
  channel TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  employee_id INTEGER,
  changes TEXT
) STRICT;
CREATE INDEX audit_time ON audit_log(at);
CREATE INDEX audit_employee ON audit_log(employee_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END;

CREATE TABLE candidates (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL,
  email TEXT, phone TEXT, source TEXT,
  department_id INTEGER REFERENCES departments(id),
  position_id INTEGER REFERENCES positions(id),
  stage TEXT NOT NULL CHECK (stage IN ('new','interview','offer','hired','rejected')),
  employee_id INTEGER UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE candidate_notes (
  id INTEGER PRIMARY KEY,
  candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  body TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  spent_on TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled','paid')),
  channel TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,${PENDING_DECISION}
) STRICT;
CREATE INDEX expenses_employee ON expenses(employee_id, status);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  candidate_id INTEGER REFERENCES candidates(id) ON DELETE CASCADE,
  expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE,
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  content BLOB NOT NULL,
  visible_to_employee INTEGER NOT NULL DEFAULT 0 CHECK (visible_to_employee IN (0,1)),
  uploaded_by INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK ((employee_id IS NOT NULL) + (candidate_id IS NOT NULL) + (expense_id IS NOT NULL) = 1)
) STRICT;
CREATE INDEX documents_employee ON documents(employee_id);
CREATE INDEX documents_candidate ON documents(candidate_id);
CREATE INDEX documents_expense ON documents(expense_id);

CREATE TABLE checklist_templates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('onboarding','offboarding'))
) STRICT;
CREATE TABLE template_items (
  id INTEGER PRIMARY KEY,
  template_id INTEGER NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL, description TEXT,
  owner_role TEXT NOT NULL CHECK (owner_role IN ('employee','manager','hr')),
  offset_days INTEGER NOT NULL
) STRICT;
CREATE INDEX template_items_template ON template_items(template_id);
CREATE TABLE checklists (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('onboarding','offboarding')),
  anchor_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX checklists_employee ON checklists(employee_id);
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  checklist_id INTEGER REFERENCES checklists(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  assignee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT,
  due_date TEXT NOT NULL,
  done_at INTEGER, done_by INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX tasks_assignee ON tasks(assignee_id, done_at);
CREATE INDEX tasks_employee ON tasks(employee_id);
CREATE INDEX tasks_checklist ON tasks(checklist_id);

CREATE TABLE leave_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  paid INTEGER NOT NULL CHECK (paid IN (0,1)),
  tracks_balance INTEGER NOT NULL CHECK (tracks_balance IN (0,1)),
  entitlement INTEGER NOT NULL CHECK (entitlement BETWEEN 0 AND 732),
  carry_max INTEGER NOT NULL CHECK (carry_max BETWEEN 0 AND 732),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;
CREATE TABLE leave_entitlements (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  entitled INTEGER NOT NULL,
  PRIMARY KEY (employee_id, type_id, year)
) STRICT;
CREATE TABLE leave_adjustments (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  half_days INTEGER NOT NULL CHECK (half_days <> 0),
  reason TEXT NOT NULL,
  created_by INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX leave_adjustments_owner ON leave_adjustments(employee_id, type_id, year);
CREATE TABLE holidays (id INTEGER PRIMARY KEY, date TEXT NOT NULL UNIQUE, name TEXT NOT NULL) STRICT;
CREATE TABLE leave_requests (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type_id INTEGER NOT NULL REFERENCES leave_types(id),
  start_date TEXT NOT NULL, start_part TEXT NOT NULL CHECK (start_part IN ('full','am','pm')),
  end_date TEXT NOT NULL, end_part TEXT NOT NULL CHECK (end_part IN ('full','am','pm')),
  start_slot INTEGER NOT NULL, end_slot INTEGER NOT NULL,
  half_days INTEGER NOT NULL CHECK (half_days > 0),
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled')),
  channel TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER,${PENDING_DECISION},
  CHECK (end_slot >= start_slot)
) STRICT;
CREATE INDEX leave_requests_owner ON leave_requests(employee_id, status);
CREATE INDEX leave_requests_dates ON leave_requests(start_date, end_date);
CREATE TABLE leave_request_years (
  request_id INTEGER NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  half_days INTEGER NOT NULL CHECK (half_days >= 0),
  PRIMARY KEY (request_id, year)
) STRICT;

CREATE TABLE attendance (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  check_in INTEGER NOT NULL,
  check_out INTEGER,
  forgotten INTEGER NOT NULL DEFAULT 0 CHECK (forgotten IN (0,1)),
  source TEXT NOT NULL,
  CHECK (check_out IS NULL OR check_out > check_in)
) STRICT;
CREATE INDEX attendance_owner ON attendance(employee_id, work_date);
CREATE UNIQUE INDEX attendance_running ON attendance(employee_id) WHERE check_out IS NULL AND forgotten = 0;
CREATE TABLE attendance_corrections (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  attendance_id INTEGER REFERENCES attendance(id) ON DELETE SET NULL,
  work_date TEXT NOT NULL,
  check_in INTEGER NOT NULL, check_out INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at INTEGER NOT NULL,${PENDING_DECISION},
  CHECK (check_out > check_in)
) STRICT;
CREATE INDEX corrections_owner ON attendance_corrections(employee_id, status);

CREATE TABLE salaries (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  basis TEXT NOT NULL CHECK (basis IN ('monthly','hourly')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  valid_from TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (employee_id, valid_from)
) STRICT;
CREATE TABLE pay_components (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('earning','deduction')),
  calc TEXT NOT NULL CHECK (calc IN ('fixed','percent_base','percent_gross','overtime_hour')),
  value INTEGER NOT NULL CHECK (value >= 0),
  prorate INTEGER NOT NULL DEFAULT 0 CHECK (prorate IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  CHECK (kind = 'deduction' OR calc <> 'percent_gross'),
  CHECK (kind = 'earning' OR calc <> 'overtime_hour')
) STRICT;
CREATE TABLE employee_components (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  component_id INTEGER NOT NULL REFERENCES pay_components(id) ON DELETE CASCADE,
  value INTEGER CHECK (value IS NULL OR value >= 0),
  PRIMARY KEY (employee_id, component_id)
) STRICT;
CREATE TABLE payroll_runs (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('draft','approved')),
  calculated_at INTEGER NOT NULL,
  approved_by INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  approved_at INTEGER
) STRICT;
CREATE TABLE payroll_extras (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('earning','deduction')),
  amount INTEGER NOT NULL CHECK (amount > 0)
) STRICT;
CREATE TABLE payslips (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  details TEXT NOT NULL,
  warnings TEXT NOT NULL,
  gross INTEGER NOT NULL, deductions INTEGER NOT NULL, net INTEGER NOT NULL,
  UNIQUE (run_id, employee_id),
  CHECK (net = gross - deductions)
) STRICT;
CREATE INDEX payslips_employee ON payslips(employee_id);
CREATE TABLE payslip_lines (
  id INTEGER PRIMARY KEY,
  payslip_id INTEGER NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('earning','deduction')),
  label TEXT NOT NULL, explanation TEXT,
  amount INTEGER NOT NULL
) STRICT;
CREATE INDEX payslip_lines_payslip ON payslip_lines(payslip_id);
CREATE TABLE payslip_links (
  token_hash TEXT PRIMARY KEY,
  payslip_id INTEGER NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE TABLE announcements (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL, body TEXT NOT NULL,
  department_id INTEGER REFERENCES departments(id),
  author_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  published_at INTEGER NOT NULL
) STRICT;
CREATE TABLE announcement_reads (
  announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY (announcement_id, employee_id)
) STRICT;
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','answered','closed')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX tickets_employee ON tickets(employee_id);
CREATE TABLE ticket_messages (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  from_hr INTEGER NOT NULL CHECK (from_hr IN (0,1)),
  body TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX ticket_messages_ticket ON ticket_messages(ticket_id);

CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT, due_date TEXT,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dropped')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX goals_employee ON goals(employee_id);
CREATE TABLE review_cycles (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, due_date TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  cycle_id INTEGER NOT NULL REFERENCES review_cycles(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  self_text TEXT, self_done_at INTEGER,
  manager_text TEXT, rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  reviewer_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  shared_at INTEGER, acknowledged_at INTEGER,
  UNIQUE (cycle_id, employee_id)
) STRICT;
CREATE INDEX reviews_employee ON reviews(employee_id);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, text TEXT NOT NULL, link TEXT,
  created_at INTEGER NOT NULL, read_at INTEGER
) STRICT;
CREATE INDEX notifications_owner ON notifications(employee_id, read_at);

CREATE TABLE wa_links (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','simulator')),
  wa_user_id TEXT UNIQUE,
  phone TEXT UNIQUE,
  linked_at INTEGER NOT NULL,
  last_inbound_at INTEGER,
  PRIMARY KEY (employee_id, channel)
) STRICT;
CREATE TABLE wa_link_codes (
  employee_id INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE wa_code_attempts (id INTEGER PRIMARY KEY, sender TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX wa_code_attempts_sender ON wa_code_attempts(sender, at);
CREATE TABLE wa_inbound (
  id INTEGER PRIMARY KEY,
  wa_message_id TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','simulator')),
  wa_user_id TEXT, phone TEXT,
  employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  body TEXT, media_id TEXT, media_type TEXT,
  sent_at INTEGER NOT NULL, received_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('received','done','ignored','failed'))
) STRICT;
CREATE INDEX wa_inbound_status ON wa_inbound(status);
CREATE INDEX wa_inbound_employee ON wa_inbound(employee_id, channel);
CREATE TABLE wa_dialogs (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','simulator')),
  state TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (employee_id, channel)
) STRICT;
CREATE TABLE wa_outbox (
  id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','simulator')),
  wa_user_id TEXT, phone TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('reply','notice')),
  body TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','delivered','read','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  wa_message_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX wa_outbox_due ON wa_outbox(status, next_at);
CREATE INDEX wa_outbox_message ON wa_outbox(wa_message_id);
CREATE INDEX wa_outbox_employee ON wa_outbox(employee_id, channel);

CREATE TABLE demo_records (
  table_name TEXT NOT NULL, record_id INTEGER NOT NULL, PRIMARY KEY (table_name, record_id)
) STRICT;
`;

// Agreed weekly working time with its history, so that old timesheets and payrolls keep their planned time.
const second = `
CREATE TABLE work_times (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  valid_from TEXT NOT NULL,
  weekly_minutes INTEGER NOT NULL CHECK (weekly_minutes BETWEEN 0 AND 10080),
  PRIMARY KEY (employee_id, valid_from)
) STRICT;
INSERT INTO work_times (employee_id, valid_from, weekly_minutes) SELECT id, '1900-01-01', weekly_minutes FROM employees;
`;

// The limit for days carried out of a finished leave year; a new limit must not change old balances.
const third = `
CREATE TABLE leave_carry_limits (
  type_id INTEGER NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  carry_max INTEGER NOT NULL CHECK (carry_max >= 0),
  PRIMARY KEY (type_id, year)
) STRICT;
`;

export const migrations = [first, second, third];
