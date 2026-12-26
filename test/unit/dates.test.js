import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays, addMonths, daysBetween, eachDay, formatHalfDays, formatMinutes, formatRange, isDate, isMonth, isZone,
  localDate, localTime, monthEnd, weekday, zonedSpan, zonedToUtc,
} from '../../src/core/dates.js';

test('accepts only real calendar dates', () => {
  assert.ok(isDate('2028-02-29'));
  for (const wrong of ['2026-02-29', '2026-13-01', '2026-1-1', '', null, 20260101, '2026-01-01T00:00', '1800-01-01']) assert.equal(isDate(wrong), false, String(wrong));
  assert.ok(isMonth('2026-12'));
  assert.equal(isMonth('2026-13'), false);
});

test('calculates with days and months across year ends and leap years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(monthEnd('2028-02'), '2028-02-29');
  assert.equal(weekday('2026-03-02'), 1);
  assert.equal(weekday('2026-03-08'), 7);
  assert.deepEqual(eachDay('2026-02-27', '2026-03-01'), ['2026-02-27', '2026-02-28', '2026-03-01']);
});

test('the company time zone decides which day it is', () => {
  const late = Date.parse('2026-03-02T20:00:00Z');
  assert.equal(localDate(late, 'UTC'), '2026-03-02');
  assert.equal(localDate(late, 'Asia/Kolkata'), '2026-03-03');
  assert.equal(localTime(late, 'Asia/Kolkata'), '01:30');
  assert.equal(localDate(Date.parse('2026-03-02T03:00:00Z'), 'America/New_York'), '2026-03-01');
});

test('converts wall clock times, also around clock changes', () => {
  const iso = (ms) => new Date(ms).toISOString();
  assert.equal(iso(zonedToUtc('2026-01-15', '08:00', 'Europe/Berlin')), '2026-01-15T07:00:00.000Z');
  assert.equal(iso(zonedToUtc('2026-07-15', '08:00', 'Europe/Berlin')), '2026-07-15T06:00:00.000Z');
  // 29 March 2026, 02:30 does not exist in Berlin and moves forward; 25 October has 02:30 twice, the first counts.
  assert.equal(iso(zonedToUtc('2026-03-29', '02:30', 'Europe/Berlin')), '2026-03-29T01:30:00.000Z');
  assert.equal(iso(zonedToUtc('2026-10-25', '02:30', 'Europe/Berlin')), '2026-10-25T00:30:00.000Z');
  assert.equal(iso(zonedToUtc('2026-10-25', '08:00', 'Europe/Berlin')), '2026-10-25T07:00:00.000Z');
});

test('a night shift over a clock change has its real length', () => {
  const [from, to] = zonedSpan('2026-03-28', '22:00', '06:00', 'Europe/Berlin');
  assert.equal((to - from) / 3_600_000, 7);
  const [start, end] = zonedSpan('2026-10-24', '22:00', '06:00', 'Europe/Berlin');
  assert.equal((end - start) / 3_600_000, 9);
});

test('knows time zones and writes ranges and durations', () => {
  assert.ok(isZone('Asia/Kolkata'));
  assert.equal(isZone('Mars/Base'), false);
  assert.equal(formatRange('2026-03-03', '2026-03-05'), '3-5 Mar 2026');
  assert.equal(formatRange('2026-12-30', '2027-01-02'), '30 Dec 2026 - 2 Jan 2027');
  assert.equal(formatRange('2026-03-30', '2026-04-02'), '30 Mar - 2 Apr 2026');
  assert.equal(formatMinutes(-90), '-1:30');
  assert.equal(formatHalfDays(5), '2.5');
  assert.equal(formatHalfDays(4), '2');
});
