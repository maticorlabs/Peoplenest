import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCancel, isYes, readCommand, readDate, readPeriod } from '../../src/whatsapp/read-text.js';

const TODAY = '2026-03-02'; // a Monday

test('dates in the ways people write them', () => {
  const cases = {
    today: '2026-03-02', Tomorrow: '2026-03-03', yesterday: '2026-03-01', friday: '2026-03-06', monday: '2026-03-09', 'on Tue': '2026-03-03', '2026-05-04': '2026-05-04',
    '4.5.': '2026-05-04', '4.5': '2026-05-04', '04/05/2026': '2026-05-04', '4-5-26': '2026-05-04', '4 May': '2026-05-04', 'May 4th': '2026-05-04',
    '4th may 2027': '2027-05-04', '4. December': '2026-12-04', '1 Jan': '2026-01-01', '30 Dec': '2026-12-30', '29.2.': null, '31.4.': null, '12.13.': null,
    'blue': null, '': null, '99': null, '4 Foo': null, '4.5.1': null,
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(readDate(text, TODAY), expected, text);
  assert.equal(readDate('2 Jan', '2026-12-20'), '2027-01-02', 'the next January');
  assert.equal(readDate('20 Dec', '2027-01-05'), '2026-12-20', 'a few weeks ago');
});

test('periods', () => {
  assert.deepEqual(readPeriod('4 May to 8 May', TODAY), ['2026-05-04', '2026-05-08']);
  assert.deepEqual(readPeriod('from 30.12. - 2.1.', TODAY), ['2026-12-30', '2027-01-02']);
  assert.deepEqual(readPeriod('tomorrow', TODAY), ['2026-03-03', '2026-03-03']);
  assert.equal(readPeriod('4 May to never', TODAY), null);
  assert.equal(readPeriod('sometime', TODAY), null);
});

test('commands', () => {
  const cases = {
    Help: ['help'], '?': ['help'], 'My balance': ['balance'], 'Leave balance.': ['balance'], 'my leave': ['my leave'], 'APPLY LEAVE': ['apply leave', null],
    'apply for leave 4 May to 8 May': ['apply leave', '4 May to 8 May'], leave: ['apply leave', null], 'cancel leave L12': ['cancel leave', '12'], 'Check in': ['check in'],
    checkin: ['check in'], 'clock-out': ['check out'], 'pay slip': ['payslip'], 'public holidays': ['holidays'], 'my tasks': ['my tasks'], 'done T12': ['done', '12'], 'done 12': ['done', '12'],
    'ask HR: Where is my Form?': ['ask hr', 'Where is my Form?'], 'ask hr': ['ask hr', null], 'question 5 Thank You': ['question', '5', 'Thank You'], 'expense 45,90 Taxi': ['expense', '45,90 Taxi'],
    news: ['news'], approvals: ['approvals'], 'approve L12': ['approve', 'L', '12'], 'approve l 12': ['approve', 'l', '12'], approve: ['approve', null, null], 'Approve 12': ['approve', null, '12'],
    'reject E7 Receipt is missing': ['reject', 'E', '7', 'Receipt is missing'], 'reject L12': ['reject', 'L', '12', null], unlink: ['unlink'],
  };
  for (const [text, [name, ...args]] of Object.entries(cases)) {
    const command = readCommand(text);
    assert.equal(command?.name, name, text);
    if (args.length) assert.deepEqual(command.args, args, text);
  }
});

test('whole sentences work for commands that only show something or ask before saving', () => {
  const cases = {
    'How many leave days do I have left?': ['balance'], 'what is my leave balance?': ['balance'], 'Do I have vacation left': ['balance'], 'how many holidays do i have left': ['balance'],
    'When is the next holiday?': ['holidays'], 'show me the public holidays': ['holidays'], 'please send me my payslip': ['payslip'], 'Can I get my salary slip please?': ['payslip'],
    'I want to apply for leave from 4 May to 8 May': ['apply leave', 'from 4 may to 8 may'], 'I need a day off': ['apply leave', null], 'can i take tomorrow off?': ['apply leave', 'tomorrow'],
    "I'd like to take leave on friday": ['apply leave', 'friday'],
  };
  for (const [text, [name, ...args]] of Object.entries(cases)) {
    const command = readCommand(text);
    assert.equal(command?.name, name, text);
    if (args.length) assert.deepEqual(command.args, args, text);
  }
  for (const text of ['can i check in', 'I want to approve L12', 'please check me out', 'i want to cancel my leave', 'what is wrong with my payslip', "I don't have leave left", 'show me the salary of Anna', 'when does the office open', 'can i take this back']) {
    assert.equal(readCommand(text), null, text);
  }
});

test('sentences and dangerous half matches are no commands', () => {
  for (const text of ['please approve everything', 'approve all', 'approve L12 and L13', 'I cannot check in', 'check in tomorrow', 'reject everything', 'done', 'cancel', 'yes', '12', 'link AAAA', 'balance sheet', '']) {
    assert.equal(readCommand(text), null, text);
  }
  assert.ok(isYes('Yes.') && isYes('ok') && !isYes('yes please not') && !isYes('1'));
  assert.ok(isCancel('0') && isCancel('Cancel') && !isCancel('cancel leave 3'));
});

test('long texts are read quickly', () => {
  const started = performance.now();
  for (const text of ['expense '.repeat(600), `leave ${' '.repeat(4000)}x`, `ask hr${' ,'.repeat(2000)}`, `${'('.repeat(4000)}`, `can i ${'take '.repeat(800)}`, `how many ${'day '.repeat(25)}`]) {
    readCommand(text);
    readPeriod(text, TODAY);
  }
  assert.ok(performance.now() - started < 1000);
});
