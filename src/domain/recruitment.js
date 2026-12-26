import { changesBetween } from '../core/audit.js';
import { conflict, invalidField, notFound } from '../core/errors.js';
import { parse, v } from '../core/validate.js';
import { plain } from './people.js';

const OPEN_STAGES = ['new', 'interview', 'offer', 'rejected'];
const FIELDS = {
  first_name: v.text(80),
  last_name: v.text(80),
  email: v.email({ optional: true }),
  phone: v.phone({ optional: true }),
  source: v.text(80, { optional: true }),
  department_id: v.id({ optional: true }),
  position_id: v.id({ optional: true }),
  stage: v.oneOf(OPEN_STAGES, { fallback: 'new' }),
};

/** Applicants are deleted for good, the audit log is not: it names the changed fields, but no values except the stage. */
const withoutValues = (changes) => Object.fromEntries(Object.entries(changes).map(([name, values]) => [name, name === 'stage' ? values : ['hidden', 'hidden']]));

/** Applicants up to the moment they become employees. Only HR and administrators have access. */
export function createRecruitment({ db, clock, policy, people, tasks, documents, audit }) {
  const SELECT = `
    SELECT c.*, d.name AS department, p.name AS position FROM candidates c
    LEFT JOIN departments d ON d.id = c.department_id LEFT JOIN positions p ON p.id = c.position_id`;
  const get = (id) => {
    const row = db.get(`${SELECT} WHERE c.id = ?`, id);
    if (!row) throw notFound('This candidate');
    return row;
  };
  const checkReferences = (row) => {
    for (const [field, table] of [['department_id', 'departments'], ['position_id', 'positions']]) {
      if (row[field] && !db.value(`SELECT 1 FROM ${table} WHERE id = ?`, row[field])) throw invalidField(field, 'This entry does not exist.');
    }
  };
  const open = (id) => {
    const row = get(id);
    if (row.stage === 'hired') throw conflict('This candidate has already become an employee.');
    return row;
  };

  return {
    list(actor, { q = '' } = {}) {
      policy.requireStaff(actor);
      const words = plain(String(q)).split(/\s+/).filter(Boolean);
      return db.all(`${SELECT} ORDER BY c.updated_at DESC`).filter((row) => {
        const text = plain([row.first_name, row.last_name, row.position, row.department, row.source].filter(Boolean).join(' '));
        return words.every((word) => text.includes(word));
      });
    },
    read(actor, id) {
      policy.requireStaff(actor);
      return {
        ...get(id),
        notes: db.all(
          `SELECT n.id, n.body, n.created_at, e.first_name || ' ' || e.last_name AS author
           FROM candidate_notes n LEFT JOIN employees e ON e.id = n.author_id WHERE n.candidate_id = ? ORDER BY n.id DESC`, id,
        ),
        documents: documents.listFor('candidate_id', id),
      };
    },
    create(actor, input) {
      policy.requireStaff(actor);
      const row = parse(FIELDS, input);
      return db.tx(() => {
        checkReferences(row);
        const id = db.insert('candidates', { ...row, created_at: clock.now(), updated_at: clock.now() });
        audit(actor, 'create', 'candidate', id, { changes: withoutValues(changesBetween(null, row)) });
        return id;
      });
    },
    change(actor, id, input) {
      policy.requireStaff(actor);
      const values = parse(FIELDS, input, { partial: true });
      db.tx(() => {
        const before = open(id);
        checkReferences(values);
        const changes = changesBetween(before, values);
        if (!Object.keys(changes).length) return;
        db.update('candidates', id, { ...values, updated_at: clock.now() });
        audit(actor, 'change', 'candidate', id, { changes: withoutValues(changes) });
      });
    },
    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        open(id);
        db.run('DELETE FROM candidates WHERE id = ?', id);
        audit(actor, 'delete', 'candidate', id);
      });
    },
    addNote(actor, id, input) {
      policy.requireStaff(actor);
      const { body } = parse({ body: v.text(4000, { lines: true }) }, input);
      return db.tx(() => {
        get(id);
        db.update('candidates', id, { updated_at: clock.now() });
        return db.insert('candidate_notes', { candidate_id: id, author_id: actor.employeeId, body, created_at: clock.now() });
      });
    },
    addDocument(actor, id, file) {
      policy.requireStaff(actor);
      get(id);
      return documents.store(actor, 'candidate_id', id, file);
    },

    /** Creates the employee and the checklist exactly once; a repeated call returns the same person. */
    convert(actor, id, input) {
      policy.requireStaff(actor);
      const data = parse({ hire_date: v.date(), manager_id: v.id({ optional: true }), template_id: v.id({ optional: true }) }, input);
      return db.tx(() => {
        const row = get(id);
        if (row.employee_id) return row.employee_id;
        if (row.stage !== 'offer') throw conflict('Only candidates in the stage "offer" can become employees.');
        const employeeId = people.create(actor, {
          first_name: row.first_name, last_name: row.last_name, personal_email: row.email, phone: row.phone,
          department_id: row.department_id, position_id: row.position_id, hire_date: data.hire_date, manager_id: data.manager_id,
        });
        db.update('candidates', id, { stage: 'hired', employee_id: employeeId, updated_at: clock.now() });
        db.run(
          `INSERT INTO documents (employee_id, name, mime, size, content, uploaded_by, created_at)
           SELECT ?, name, mime, size, content, uploaded_by, created_at FROM documents WHERE candidate_id = ?`, employeeId, id,
        );
        if (data.template_id) tasks.start(actor, { employee_id: employeeId, template_id: data.template_id });
        audit(actor, 'convert', 'candidate', id, { employeeId });
        return employeeId;
      });
    },
  };
}
