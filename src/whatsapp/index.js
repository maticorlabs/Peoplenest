import { createClaude } from './claude.js';
import { createConnection } from './connection.js';
import { createConversation } from './conversation.js';
import { createGraphApi } from './graph-api.js';
import { createInbox } from './inbox.js';
import { createLinks } from './links.js';
import { createOutbox } from './outbox.js';
import { createSimulator } from './simulator.js';

const TICK = 5_000;

/** Puts the parts of the WhatsApp channel together. */
export function createWhatsApp(app) {
  const parts = { ...app, simulatorFiles: new Map(), localAddress: () => `http://localhost:${app.port}` };
  parts.graph = createGraphApi(parts);
  parts.outbox = createOutbox(parts);
  parts.links = createLinks(parts);
  parts.claude = createClaude(parts);
  parts.conversation = createConversation(parts);
  parts.inbox = createInbox(parts);
  parts.connection = createConnection(parts);
  parts.simulator = createSimulator(parts);
  const { links, outbox, inbox, connection, simulator, claude } = parts;
  let timer = null;
  return {
    links, outbox, inbox, connection, simulator, claude,
    /** Repeats due messages and continues what was interrupted by a stop. */
    start() {
      const tick = () => {
        inbox.kick();
        outbox.kick();
      };
      timer = setInterval(tick, TICK);
      tick();
    },
    async stop() {
      clearInterval(timer);
      await inbox.idle();
      await outbox.idle();
    },
    async idle() {
      await inbox.idle();
      await outbox.idle();
    },
  };
}
