import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
const chosen = process.env.PEOPLENEST_DATA;
export const folder = chosen ? (isAbsolute(chosen) ? chosen : resolve(root, chosen)) : join(root, 'data');
/** 127.0.0.1: this PC only; 0.0.0.0 or :: every network connection. All of them also answer at 127.0.0.1, where start and stop ask. */
export const HOSTS = ['127.0.0.1', '0.0.0.0', '::'];
export const host = process.env.PEOPLENEST_HOST || HOSTS[0];
export const port = Number(process.env.PORT || 4310);
export const runningFile = join(folder, 'running.json');

/** The note a running server leaves for start and stop. */
export function readRunning() {
  try {
    return JSON.parse(readFileSync(runningFile, 'utf8'));
  } catch {
    return null;
  }
}

/** True only when exactly the server that wrote the note answers. */
export async function answers(note) {
  if (!note) return false;
  try {
    const reply = await fetch(`http://127.0.0.1:${note.port}/healthz`, { signal: AbortSignal.timeout(3000) });
    return (await reply.json()).instance === note.instance;
  } catch {
    return false;
  }
}
