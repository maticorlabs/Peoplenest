import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectType } from '../../src/domain/documents.js';

const bytes = (...parts) => Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

test('recognises permitted files by content', () => {
  assert.equal(detectType(bytes('%PDF-1.7\n')).ending, '.pdf');
  assert.equal(detectType(bytes([0x89], 'PNG\r\n', [0x1a, 0x0a], 'x')).ending, '.png');
  assert.equal(detectType(bytes([0xff, 0xd8, 0xff, 0xe0])).ending, '.jpg');
  assert.equal(detectType(bytes('PK\x03\x04[Content_Types].xml word/document.xml')).ending, '.docx');
  assert.equal(detectType(bytes('PK\x03\x04[Content_Types].xml xl/workbook.xml')).ending, '.xlsx');
  assert.equal(detectType(Buffer.from('Grüße')).ending, '.txt');
});

test('refuses programs, archives, macros and unknown content', () => {
  for (const wrong of [
    bytes('MZ', [0, 1, 2]), bytes('PK\x03\x04 other.txt'), bytes('PK\x03\x04[Content_Types].xml word/document.xml word/vbaProject.bin'),
    bytes([0xff, 0xfe, 0x41]), Buffer.alloc(0),
  ]) assert.equal(detectType(wrong), null);
});
