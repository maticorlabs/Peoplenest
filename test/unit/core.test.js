import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changesBetween } from '../../src/core/audit.js';
import { decrypt, encrypt, hashPassword, randomCode, safeEqual, verifyPassword } from '../../src/core/crypto.js';
import { parseCsv, plainCell, toCsv } from '../../src/core/csv.js';
import { parse, v } from '../../src/core/validate.js';
import { CHEAP } from '../helpers/app.js';

const key = Buffer.alloc(32, 7);

test('passwords are salted and verified', async () => {
  const one = await hashPassword('correct horse', CHEAP);
  const two = await hashPassword('correct horse', CHEAP);
  assert.notEqual(one, two);
  assert.ok(await verifyPassword('correct horse', one));
  assert.equal(await verifyPassword('correct hors', one), false);
  assert.equal(await verifyPassword('anything', 'broken'), false);
});

test('encrypted secrets cannot be read, changed or moved to another name', () => {
  const sealed = encrypt(key, 'token', 'EAAB-secret');
  assert.equal(decrypt(key, 'token', sealed), 'EAAB-secret');
  assert.equal(sealed.includes('EAAB'), false);
  assert.throws(() => decrypt(key, 'other', sealed));
  assert.throws(() => decrypt(Buffer.alloc(32, 8), 'token', sealed));
  sealed[sealed.length - 1] ^= 1;
  assert.throws(() => decrypt(key, 'token', sealed));
});

test('codes avoid characters that are easily confused', () => {
  assert.match(randomCode(400), /^[2-9A-HJKMNP-Z]{400}$/);
  assert.ok(safeEqual('abc', 'abc'));
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('CSV survives a round trip, including quotes, line breaks and other separators', () => {
  const rows = [['a', 'b'], ['say "hi"', 'two\nlines'], ['x,y', ' space ']];
  assert.deepEqual(parseCsv(toCsv(rows[0], rows.slice(1))), rows);
  assert.deepEqual(parseCsv('a;b\r\n1;2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.throws(() => parseCsv('a,"b\n1,2'), SyntaxError);
});

test('CSV cells cannot become formulas in a spreadsheet', () => {
  const text = toCsv(['h'], [['=1+1'], ['+49 30'], ['-2'], ['@SUM(A1)'], ['\tx'], [-5]]);
  const cells = parseCsv(text).slice(1).map(([value]) => value);
  assert.deepEqual(cells, ["'=1+1", "'+49 30", "'-2", "'@SUM(A1)", "'\tx", '-5']);
  assert.equal(plainCell("'+49 30"), '+49 30');
  assert.equal(plainCell("'normal"), "'normal");
});

test('validation refuses unknown fields and reports all problems at once', () => {
  const schema = { name: v.text(5), age: v.int(0, 10, { optional: true }), day: v.date() };
  assert.deepEqual(parse(schema, { name: '  Al  ', day: '2026-01-01' }), { name: 'Al', age: null, day: '2026-01-01' });
  assert.throws(() => parse(schema, { name: 'too long', age: 11, day: 'x', role: 'admin' }), (error) => {
    assert.deepEqual(Object.keys(error.fields).sort(), ['age', 'day', 'name', 'role']);
    return error.status === 400;
  });
  assert.throws(() => parse(schema, []), { status: 400 });
  assert.throws(() => parse(schema, JSON.parse('{"__proto__": {"name": "x"}, "name":"a","day":"2026-01-01"}')), { status: 400 });
});

test('partial validation returns only the sent fields', () => {
  const schema = { name: v.text(5), note: v.text(50, { optional: true, lines: true }) };
  assert.deepEqual(parse(schema, { note: '' }, { partial: true }), { note: null });
  assert.throws(() => parse(schema, { name: '' }, { partial: true }), { status: 400 });
  assert.equal(parse(schema, { note: ' a\r\nb ' }, { partial: true }).note, 'a\nb');
  assert.throws(() => parse(schema, { note: 'x\u202ey' }, { partial: true }), { status: 400 });
});

test('the audit notes what changed but hides sensitive values', () => {
  assert.deepEqual(
    changesBetween({ a: 1, b: 2, bank_account: 'old' }, { a: 1, b: 3, bank_account: 'new' }),
    { b: [2, 3], bank_account: ['hidden', 'hidden'] },
  );
});
