import { AppError } from '../core/errors.js';
import { MAX_FILE } from '../domain/documents.js';
import { createCommands } from './commands.js';
import { GraphError } from './graph-api.js';
import { isCancel, isYes, readCommand, readNumber } from './read-text.js';
import { text } from './texts/index.js';

export const DIALOG_MS = 15 * 60_000;

/** Leads the dialogue: finds out what a message means here and returns exactly one reply. */
export function createConversation(parts) {
  const { db, clock, policy, claude, graph, simulatorFiles, log } = parts;
  const commands = createCommands(parts);
  const { run, dialogs, propose, menu, continueExpense } = commands;

  function load(actor) {
    const row = db.get('SELECT state, expires_at FROM wa_dialogs WHERE employee_id = ? AND channel = ?', actor.employeeId, actor.channel);
    return row ? { ...JSON.parse(row.state), expired: row.expires_at <= clock.now() } : null;
  }
  const clear = (actor) => db.run('DELETE FROM wa_dialogs WHERE employee_id = ? AND channel = ?', actor.employeeId, actor.channel);
  const save = (actor, state) => db.run(
    'INSERT INTO wa_dialogs (employee_id, channel, state, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (employee_id, channel) DO UPDATE SET state = excluded.state, expires_at = excluded.expires_at',
    actor.employeeId, actor.channel, JSON.stringify(state), clock.now() + DIALOG_MS,
  );
  const stepOf = (state) => (state && !state.expired ? dialogs[state.name][state.step] : null);

  /** A command, unless the dialogue is waiting for any kind of text. */
  function meaning(state, body) {
    const step = stepOf(state);
    const command = step?.free ? null : readCommand(body);
    // "leave ..." and "expense ..." followed by words that were not understood may be free text.
    return { step, command };
  }

  async function fetchFile(actor, file) {
    if (actor.channel === 'simulator') {
      const content = simulatorFiles.get(file.id);
      if (!content) throw new AppError(409, 'file', text('expense.file_failed'));
      return content;
    }
    try {
      return await graph.media(file.id, MAX_FILE);
    } catch (error) {
      if (!(error instanceof GraphError)) throw error;
      log('warn', 'whatsapp_media_failed', { code: error.code });
      throw new AppError(502, 'file', text('expense.file_failed'));
    }
  }

  return {
    /** Everything that takes time happens here, before the transaction. */
    async prepare(actor, message) {
      const body = message.body ?? '';
      const state = load(actor);
      const { step, command } = meaning(state, body);
      if (step && state.name === 'expense' && state.step === 'confirm' && state.data.file && message.type === 'text' && isYes(body)) {
        return { file: await fetchFile(actor, state.data.file) };
      }
      const listed = !step || state.name === 'menu';
      const understood = command || isCancel(body) || isYes(body) || readNumber(body) !== null;
      if (message.type === 'text' && listed && !understood && actor.channel === 'whatsapp') return { proposal: await claude.interpret(actor.employeeId, body) };
      return {};
    },

    /** Runs inside the transaction that also stores the reply. */
    answer(actor, message, { file = null, proposal = null } = {}) {
      const body = message.body ?? '';
      const state = load(actor);
      const photo = message.type === 'file' && message.media_id ? { id: message.media_id } : null;
      const ctx = { actor, body, file, photo, today: policy.today(), next: (name, step, data) => save(actor, { name, step, data }) };
      const { step, command } = meaning(state, body);
      if (state && !(step && (!command || step.free))) clear(actor);

      if (step && isCancel(body)) {
        clear(actor);
        return text('cancelled');
      }
      if (command) return run[command.name](ctx, command.args);
      if (message.type === 'other') return text('only_text');
      if (step && !(state.name === 'menu' && (proposal || readNumber(body) === null))) {
        // The dialogue ends unless the step names the next one.
        clear(actor);
        return step(ctx, state.data);
      }
      if (photo) return continueExpense(ctx, { file: photo });
      if (state?.expired && (isYes(body) || readNumber(body) !== null)) return text('expired');
      if (proposal) return propose(ctx, proposal);
      if (isCancel(body)) return text('nothing_open');
      return `${text('not_understood')}\n\n${menu(ctx)}`;
    },

    /** The same explanation as in the web application, with the way out of a dialogue. */
    explain(error, actor) {
      const detail = Object.values(error.fields ?? {})[0] ?? error.message;
      return actor && stepOf(load(actor)) ? `${detail}\n\n${text('way_out')}` : detail;
    },
  };
}
