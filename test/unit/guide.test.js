import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isCancel, readCommand } from '../../src/whatsapp/read-text.js';

globalThis.document ??= { body: { append() {} }, createElement: () => ({ setAttribute() {}, append() {}, dataset: {} }) };
const { readGuide } = await import('../../public/js/pages/guide.js');
const { TRIES } = await import('../../public/js/pages/whatsapp.js');
const folder = new URL('../../public/guide/', import.meta.url);
const guides = readdirSync(folder).map((name) => [name, readFileSync(new URL(name, folder), 'utf8')]);

test('every guide is read completely: title, sections, lists and tables', () => {
  assert.equal(guides.length, 6);
  for (const [name, source] of guides) {
    const { title, sections } = readGuide(source);
    assert.ok(title, name);
    assert.ok(sections.length >= 3, name);
    for (const { heading, parts } of sections) {
      assert.ok(parts.length, `${name}: ${heading}`);
      for (const { kind, items } of parts) {
        if (kind === 'table') assert.equal(new Set(items.map((row) => row.length)).size, 1, `${name}: ${heading}`);
        if (kind === 'p') assert.doesNotMatch(items[0], /^(#|-|\d+\.|\|)/, `${name}: ${items[0].slice(0, 40)}`);
      }
    }
  }
});

test('links between the guides lead somewhere', () => {
  const names = guides.map(([name]) => name);
  for (const [name, source] of guides) for (const [, target] of source.matchAll(/\]\(([^)]+)\)/g)) assert.ok(target.startsWith('https://') || names.includes(target), `${name}: ${target}`);
});

test('every WhatsApp command in the guide and in the simulator is understood', () => {
  const daily = guides.find(([name]) => name === 'daily.md')[1];
  const table = daily.split('\n').filter((line) => line.startsWith('| ')).map((line) => line.split('|').at(-2));
  const commands = [...table, daily.split('## For managers')[1].split('##')[0]].flatMap((text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
  assert.ok(commands.length > 15);
  for (const command of [...commands, ...TRIES]) assert.ok(readCommand(command) || isCancel(command), command);
});
