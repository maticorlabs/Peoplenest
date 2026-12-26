import { randomToken } from '../core/crypto.js';
import { invalid, notFound } from '../core/errors.js';
import { parse, v } from '../core/validate.js';
import { detectType } from '../domain/documents.js';

const KEPT_FILES = 10;

/** Lets an administrator write as if by phone. Same code as the webhook, but nothing leaves the PC. */
export function createSimulator({ db, clock, policy, people, inbox, simulatorFiles }) {
  function person(actor, employeeId) {
    policy.requireAdmin(actor);
    if (employeeId !== actor.employeeId && !policy.isDemo(employeeId)) throw notFound('This person');
    if (!policy.withAccess([employeeId]).length) throw notFound('This person');
    return employeeId;
  }
  async function deliver(employeeId, message) {
    db.tx(() => {
      db.run("INSERT OR IGNORE INTO wa_links (employee_id, channel, linked_at) VALUES (?, 'simulator', ?)", employeeId, clock.now());
      inbox.store({ id: `sim.${randomToken(12)}`, channel: 'simulator', sent_at: clock.now(), ...message }, employeeId);
    });
    inbox.kick();
    await inbox.idle();
    return service.messages(employeeId);
  }

  const service = {
    people(actor) {
      policy.requireAdmin(actor);
      return people.all().filter((row) => (row.id === actor.employeeId || policy.isDemo(row.id)) && policy.withAccess([row.id]).length)
        .map((row) => ({ id: row.id, name: `${row.first_name} ${row.last_name}`, position: row.position, demo: policy.isDemo(row.id), team: policy.teamOf(row.id).length > 0 }));
    },
    messages: (employeeId) => db.all(
      `SELECT * FROM (
         SELECT 'in' AS direction, id, body, type, received_at AS at FROM wa_inbound WHERE employee_id = ? AND channel = 'simulator'
         UNION ALL SELECT 'out', id, body, kind, created_at FROM wa_outbox WHERE employee_id = ? AND channel = 'simulator')
       ORDER BY at DESC, direction = 'in', id DESC LIMIT 100`, employeeId, employeeId,
    ).reverse(),
    read: (actor, employeeId) => service.messages(person(actor, employeeId)),
    send(actor, input) {
      const { employee_id: employeeId, text } = parse({ employee_id: v.id(), text: v.text(4000, { lines: true }) }, input);
      return deliver(person(actor, employeeId), { type: 'text', body: text });
    },
    sendFile(actor, employeeId, content) {
      person(actor, employeeId);
      if (!detectType(content)) throw invalid('Please choose a photo or a PDF file.');
      const id = randomToken(8);
      simulatorFiles.set(id, content);
      while (simulatorFiles.size > KEPT_FILES) simulatorFiles.delete(simulatorFiles.keys().next().value);
      return deliver(employeeId, { type: 'file', body: null, media_id: id });
    },
    clear(actor, employeeId) {
      person(actor, employeeId);
      db.tx(() => {
        for (const table of ['wa_inbound', 'wa_outbox', 'wa_dialogs']) db.run(`DELETE FROM ${table} WHERE employee_id = ? AND channel = 'simulator'`, employeeId);
      });
    },
  };
  return service;
}
