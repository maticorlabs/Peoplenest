import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import en from '../../src/whatsapp/texts/en.js';
import { text } from '../../src/whatsapp/texts/index.js';

const root = new URL('../../src/', import.meta.url);
const code = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.js') && !name.includes('texts'))
  .map((name) => readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8')).join('\n');

test('every text key used by the code exists', () => {
  // text('key'), list('key'), text(condition ? 'one' : 'two'), text(`status.${...}`)
  const calls = [...code.matchAll(/\b(?:text|list)\(([^)]*?)(?:,|\))/g)].map((match) => match[1]);
  const keys = calls.flatMap((call) => [...call.matchAll(/'([a-z_.]+(?: [a-z]+)?)'/g)].map((match) => match[1])).filter((key) => /[._]|^[a-z ]+$/.test(key));
  assert.ok(keys.length > 90, `only ${keys.length} keys found`);
  const other = new Set(['in', 'out']);
  for (const key of keys) assert.ok(key in en || other.has(key), `text ${key} is missing`);
  const prefixes = [...code.matchAll(/text\(`([a-z_.]+)\$\{/g)].map((match) => match[1]);
  for (const prefix of prefixes) assert.ok(Object.keys(en).some((key) => key.startsWith(prefix)), `no text begins with ${prefix}`);
});

test('no text is left over', () => {
  const dynamic = [...code.matchAll(/text\(`([a-z_.]+)\$\{/g)].map((match) => match[1]);
  const unused = Object.keys(en).filter((key) => !code.includes(`'${key}'`) && !dynamic.some((prefix) => key.startsWith(prefix)));
  assert.deepEqual(unused, []);
});

test('placeholders are filled and a missing value is noticed', () => {
  assert.equal(text('check_in', { at: '08:00' }), 'Checked in at 08:00.');
  assert.throws(() => text('check_in', {}), /needs at/);
  assert.throws(() => text('unknown'), /missing/);
  assert.equal(text('ask.confirm', { body: '{at} $& $1' }).includes('{at} $& $1'), true, 'values are not interpreted');
});
