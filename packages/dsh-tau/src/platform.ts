/**
 * What dsh-arun's runs and backend, and a harness's parts, take of the process
 * they run in, so that each is given it, and a test gives its own: where they
 * say what they do, the time, new ids, and timers.
 * @module @sleepymug/dsh-arun/platform
 */

import {randomUUID} from 'node:crypto';

/** What of the process the runs, the backend and a harness take. */
export interface Platform {
  /** Say what was done, or what went wrong, to whoever runs dsh. */
  log(message: string): void;
  now(): Date;
  /** A new UUID. */
  newId(): string;
  /**
   * Run `callback` after `ms`, without keeping the process alive for it.
   * @returns what cancels it.
   */
  after(ms: number, callback: () => void): () => void;
}

/**
 * The process's own, saying what is done on dsh's stderr, after `name`:
 * dsh's logger shows no info.
 */
export function systemPlatform(name = 'dsh-arun'): Platform {
  return {
    log: message => {
      process.stderr.write(`${name}: ${message}\n`);
    },
    now: () => new Date(),
    newId: () => randomUUID(),
    after(ms, callback) {
      const timer = setTimeout(callback, ms);
      timer.unref();
      return () => {
        clearTimeout(timer);
      };
    },
  };
}
