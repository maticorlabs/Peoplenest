import { parseCsv, plainCell, toCsv } from '../core/csv.js';
import { isDate } from '../core/dates.js';
import { AppError, invalid } from '../core/errors.js';
import { parse, v } from '../core/validate.js';

export const COLUMNS = [
  'number', 'first_name', 'last_name', 'work_email', 'personal_email', 'phone', 'birth_date', 'address', 'emergency_name',
  'emergency_phone', 'national_id', 'bank_account', 'department', 'position', 'manager_number', 'employment_type',
  'weekly_hours', 'hire_date', 'last_day', 'probation_until',
];
const DATES = new Set(['birth_date', 'hire_date', 'last_day', 'probation_until']);
const MAX_ROWS = 2000;

const decodeText = (bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes); // older spreadsheet programs
  }
};

/** 31.12.2026 is clear, 01/02/2026 is not and is refused by the normal check. */
const readDate = (text) => {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  const date = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : text;
  return isDate(date) ? date : text;
};

export function createPeopleCsv({ db, policy, people, departments, positions, audit }) {
  function readRows(bytes) {
    let rows;
    try {
      rows = parseCsv(decodeText(bytes));
    } catch (error) {
      throw invalid(`The file cannot be read: ${error.message}`);
    }
    if (rows.length < 2) throw invalid('The file contains no rows below the headings.');
    if (rows.length - 1 > MAX_ROWS) throw invalid(`At most ${MAX_ROWS} rows can be imported at once.`);
    const header = rows[0].map((name) => name.trim().toLowerCase());
    const unknown = header.filter((name) => !COLUMNS.includes(name));
    if (unknown.length) throw invalid(`Unknown column: ${unknown.join(', ')}. Possible columns are ${COLUMNS.join(', ')}.`);
    if (new Set(header).size !== header.length) throw invalid('A column appears twice.');
    return rows.slice(1).map((cells, index) => {
      const row = { line: index + 2, values: {}, extra: cells.length > header.length };
      for (const [at, name] of header.entries()) row.values[name] = plainCell(cells[at] ?? '').trim();
      return row;
    }).filter((row) => row.extra || Object.values(row.values).some(Boolean));
  }

  /** Empty cells leave existing data unchanged. */
  function toFields(actor, values) {
    const fields = {};
    for (const [name, text] of Object.entries(values)) {
      if (text === '' || name === 'manager_number') continue;
      if (DATES.has(name)) fields[name] = readDate(text);
      else if (name === 'department') fields.department_id = departments.ensure(actor, text);
      else if (name === 'position') fields.position_id = positions.ensure(actor, text);
      else if (name === 'weekly_hours') {
        const hours = Number(text.replace(',', '.'));
        if (!Number.isFinite(hours)) throw new AppError(400, 'invalid', 'x', { weekly_hours: 'Please enter a number such as 38.5.' });
        fields.weekly_minutes = Math.round(hours * 60);
      } else fields[name] = text;
    }
    return fields;
  }

  const describe = (error) => (error.fields ? Object.entries(error.fields).map(([name, text]) => `${name}: ${text}`).join(' ') : error.message);
  class Undo extends Error {}

  return {
    /** With `commit` false everything is tried and undone, so the preview cannot differ from the import. */
    run(actor, bytes, { commit }) {
      policy.requireStaff(actor);
      const rows = readRows(bytes);
      const errors = [];
      const result = { created: 0, changed: 0, rows: rows.length, errors };
      const attempt = (row, work) => {
        try {
          db.tx(work);
          return true;
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          errors.push({ line: row.line, message: describe(error) });
          return false;
        }
      };
      try {
        db.tx(() => {
          const seen = new Set();
          for (const row of rows) {
            attempt(row, () => {
              if (row.extra) throw invalid('This row has more cells than there are headings.');
              const { number } = row.values;
              if (number) {
                parse({ number: v.text(20) }, { number });
                if (seen.has(number.toLowerCase())) throw invalid(`The number ${number} appears twice in the file.`);
                seen.add(number.toLowerCase());
              }
              const existing = number ? db.value('SELECT id FROM employees WHERE number = ?', number) : undefined;
              const fields = toFields(actor, row.values);
              if (existing) {
                people.change(actor, existing, fields);
                row.id = existing;
                result.changed++;
              } else {
                row.id = people.create(actor, fields);
                result.created++;
              }
            });
          }
          for (const row of rows.filter((entry) => entry.id && entry.values.manager_number)) {
            attempt(row, () => {
              const manager = db.value('SELECT id FROM employees WHERE number = ?', row.values.manager_number);
              if (!manager) throw invalid(`manager_number: Nobody has the number ${row.values.manager_number}.`);
              people.change(actor, row.id, { manager_id: manager });
            });
          }
          errors.sort((a, b) => a.line - b.line);
          if (!commit || errors.length) throw new Undo();
          audit(actor, 'import', 'employee', null, { changes: { created: [null, result.created], changed: [null, result.changed] } });
        });
        return { ...result, saved: true };
      } catch (error) {
        if (!(error instanceof Undo)) throw error;
        return { ...result, saved: false };
      }
    },

    export(actor) {
      policy.requireStaff(actor);
      const numbers = new Map(db.all('SELECT id, number FROM employees').map((row) => [row.id, row.number]));
      const rows = people.all().map((row) => COLUMNS.map((name) => {
        if (name === 'manager_number') return numbers.get(row.manager_id);
        if (name === 'weekly_hours') return row.weekly_minutes / 60;
        return row[name];
      }));
      audit(actor, 'export', 'employee', null, { changes: { rows: [null, rows.length] } });
      return toCsv(COLUMNS, rows);
    },
  };
}
