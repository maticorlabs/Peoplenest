// CSV after RFC 4180. Cells that a spreadsheet would execute get a leading apostrophe.
const RISKY = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value !== 'number' && RISKY.test(text)) text = `'${text}`;
  return /[",;\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(header, rows) {
  return '\ufeff' + [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Returns rows of text. Comma, semicolon or tab is recognised from the first line. */
export function parseCsv(input) {
  const text = input.replace(/^\ufeff/, '');
  const firstLine = text.slice(0, text.search(/\r|\n|$/));
  const count = (mark) => firstLine.split(mark).length;
  const mark = [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  let wasQuoted = false;
  const endCell = () => {
    row.push(wasQuoted ? value : value.trim());
    value = '';
    wasQuoted = false;
  };
  const endRow = () => {
    endCell();
    if (row.some((entry) => entry !== '')) rows.push(row);
    else if (rows.length) rows.push([]);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && value.trim() === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
      value = '';
    } else if (char === mark) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (!wasQuoted || char.trim()) value += char;
  }
  if (quoted) throw new SyntaxError('A quotation mark is not closed.');
  if (value !== '' || row.length || wasQuoted) endRow();
  while (rows.length && rows.at(-1).length === 0) rows.pop();
  return rows;
}

/** Undoes the protection of toCsv, so that exported files can be imported again. */
export const plainCell = (text) => (/^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text);
