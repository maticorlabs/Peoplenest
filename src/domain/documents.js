import { AppError, forbidden, invalid, notFound } from '../core/errors.js';
import { isStaff } from '../core/policy.js';

export const MAX_FILE = 10 * 1024 * 1024;
const OFFICE = 'application/vnd.openxmlformats-officedocument.';

/** Recognises permitted files by their content; the name and the browser's statement do not count. */
export function detectType(bytes) {
  const starts = (...values) => values.every((value, index) => bytes[index] === value);
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ending: '.pdf' };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', ending: '.png' };
  if (starts(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ending: '.jpg' };
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    if (!bytes.includes('[Content_Types].xml') || bytes.includes('vbaProject.bin')) return null;
    if (bytes.includes('word/document.xml')) return { mime: `${OFFICE}wordprocessingml.document`, ending: '.docx' };
    if (bytes.includes('xl/workbook.xml')) return { mime: `${OFFICE}spreadsheetml.sheet`, ending: '.xlsx' };
    return null;
  }
  if (bytes.length === 0 || bytes.includes(0)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { mime: 'text/plain; charset=utf-8', ending: '.txt' };
  } catch {
    return null;
  }
}

function fileName(name, ending) {
  const base = String(name ?? '').split(/[\\/]/).at(-1).replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/^\.+/, '').trim().slice(0, 100) || 'document';
  const same = ending === '.jpg' ? /\.jpe?g$/i.test(base) : base.toLowerCase().endsWith(ending);
  return same ? base : base + ending;
}

const OWNERS = ['employee_id', 'candidate_id', 'expense_id'];

/** Files of employees, candidates and expenses. They are stored in the database. */
export function createDocuments({ db, clock, policy, audit }) {
  const LIST = 'id, name, mime, size, visible_to_employee, created_at';
  const ownerOf = (row) => OWNERS.find((name) => row[name] !== null);
  const present = (row) => ({ ...row, visible_to_employee: Boolean(row.visible_to_employee) });

  function mayRead(actor, row) {
    if (row.candidate_id) return isStaff(actor);
    if (row.employee_id) return (isStaff(actor) && !policy.isOwnRecordOfHr(actor, row.employee_id)) || (row.employee_id === actor.employeeId && row.visible_to_employee === 1);
    const owner = db.value('SELECT employee_id FROM expenses WHERE id = ?', row.expense_id);
    return policy.level(actor, owner) !== 'none';
  }

  function requireForeign(actor, employeeId) {
    policy.requireStaff(actor);
    if (policy.isOwnRecordOfHr(actor, employeeId)) throw forbidden('Your own documents are managed by a colleague in HR or an administrator.');
  }

  const service = {
    /** Rights are checked by the caller, because they depend on the owner. */
    store(actor, owner, id, { name, content, visible = false }) {
      if (!OWNERS.includes(owner)) throw new Error('unknown owner');
      if (content.length > MAX_FILE) throw new AppError(413, 'too_large', 'The file is larger than 10 MB.');
      const type = detectType(content);
      if (!type) throw invalid('Only PDF, PNG, JPEG, Word (docx), Excel (xlsx) and text files are possible.');
      const row = {
        [owner]: id, name: fileName(name, type.ending), mime: type.mime, size: content.length, content,
        visible_to_employee: Number(visible), uploaded_by: actor.employeeId, created_at: clock.now(),
      };
      return db.tx(() => {
        if (db.value(`SELECT count(*) FROM documents WHERE ${owner} = ?`, id) >= 200) throw invalid('At most 200 files can be stored here.');
        const document = db.insert('documents', row);
        audit(actor, 'create', 'document', document, { employeeId: owner === 'employee_id' ? id : null, changes: { name: [null, row.name] } });
        return document;
      });
    },

    listFor: (owner, id) => db.all(`SELECT ${LIST} FROM documents WHERE ${owner} = ? ORDER BY id DESC`, id).map(present),

    addToEmployee(actor, employeeId, file) {
      requireForeign(actor, employeeId);
      policy.requireLevel(actor, employeeId, 'full');
      return service.store(actor, 'employee_id', employeeId, file);
    },
    listOfEmployee(actor, employeeId) {
      const level = policy.requireLevel(actor, employeeId, 'full', 'self');
      return service.listFor('employee_id', employeeId).filter((row) => row.visible_to_employee || (level === 'full' && !policy.isOwnRecordOfHr(actor, employeeId)));
    },

    open(actor, id) {
      const row = db.get('SELECT * FROM documents WHERE id = ?', id);
      if (!row || !mayRead(actor, row)) throw notFound('This file');
      return { name: row.name, mime: row.mime, content: Buffer.from(row.content) };
    },

    setVisible(actor, id, visible) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT employee_id, visible_to_employee FROM documents WHERE id = ? AND employee_id IS NOT NULL', id);
        if (!row) throw notFound('This file');
        requireForeign(actor, row.employee_id);
        db.update('documents', id, { visible_to_employee: Number(visible) });
        audit(actor, 'change', 'document', id, { employeeId: row.employee_id, changes: { visible_to_employee: [Boolean(row.visible_to_employee), visible] } });
      });
    },

    remove(actor, id) {
      policy.requireStaff(actor);
      db.tx(() => {
        const row = db.get('SELECT * FROM documents WHERE id = ?', id);
        if (!row || ownerOf(row) === 'expense_id') throw notFound('This file');
        requireForeign(actor, row.employee_id);
        db.run('DELETE FROM documents WHERE id = ?', id);
        audit(actor, 'delete', 'document', id, { employeeId: row.employee_id, changes: { name: [row.name, null] } });
      });
    },
  };
  return service;
}
