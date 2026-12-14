/**
 * The TAUs registered with dsh-tau, each one of its agents, by the name it was
 * registered as (docs/dsh-tau/tau/index.md): each kept as its directory,
 * `<name>/` in dsh-tau's `taus` folder, read from its archive as tau reads one,
 * checked as it comes, and replacing a TAU registered by that name whole. Any
 * caller that reaches dsh-tau's service registers, runs and drops them.
 * @module @sleepymug/dsh-tau/tau/taus
 */

import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {AGENT_NAME, type Agent} from '@sleepymug/arun';
import {
  describeTau,
  loadTau,
  packTau,
  type Tau,
  unpackTau,
} from '@sleepymug/tau/format';
import {messageOf} from '../util/error.ts';

/** The TAUs registered, in their folder. */
export class TauStore {
  /** @param dir - the folder of the TAUs, made as the first is registered. */
  constructor(private readonly dir: string) {}

  /**
   * Keep the TAU `archive` carries as the agent `name`, replacing one kept by
   * that name; a TAU that breaks tau's spec is refused, `invalid_argument`.
   */
  async register(
    name: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    // Read beside the TAUs, and moved in once whole: a name no TAU can have.
    const staging = await mkdtemp(join(this.dir, '.staging-'));
    try {
      try {
        await unpackTau(archive, join(staging, 'tau'));
      } catch (error) {
        throw new ConnectError(
          `dsh-tau: the TAU ${name} is refused: ${messageOf(error)}`,
          Code.InvalidArgument,
        );
      }
      const at = join(this.dir, name);
      if (existsSync(at)) await rename(at, join(staging, 'replaced'));
      await rename(join(staging, 'tau'), at);
    } finally {
      await rm(staging, {recursive: true, force: true});
    }
  }

  /** Drop the TAU kept as `name`; one not kept is `not_found`. */
  async unregister(name: string): Promise<void> {
    const at = join(this.dir, name);
    if (!AGENT_NAME.test(name) || !existsSync(at)) throw noTau(name);
    await rm(at, {recursive: true, force: true});
  }

  /** Every TAU kept, described as tau describes it, in the order of names. */
  async agents(): Promise<Agent[]> {
    let entries: string[];
    try {
      entries = await readdir(this.dir);
    } catch {
      return [];
    }
    return entries
      .filter(entry => AGENT_NAME.test(entry))
      .sort()
      .flatMap(name => {
        const tau = this.find(name);
        return tau === undefined ? [] : [describeTau(tau, name)];
      });
  }

  /** The TAU kept as `name`, described; one not kept is `not_found`. */
  describe(name: string): Agent {
    return describeTau(this.get(name), name);
  }

  /** The archive of the TAU kept as `name`; one not kept is `not_found`. */
  archive(name: string): AsyncIterable<Uint8Array> {
    return packTau(this.get(name));
  }

  /** The TAU kept as `name`; one not kept is `not_found`. */
  private get(name: string): Tau {
    const tau = this.find(name);
    if (tau === undefined) throw noTau(name);
    return tau;
  }

  /** The TAU kept as `name`; undefined for none. */
  private find(name: string): Tau | undefined {
    const at = join(this.dir, name);
    return AGENT_NAME.test(name) && existsSync(at) ? loadTau(at) : undefined;
  }
}

/** A refusal: no TAU is kept as `name`. */
function noTau(name: string): ConnectError {
  return new ConnectError(
    `dsh-tau: no agent ${name}: no TAU is registered as ${name}`,
    Code.NotFound,
  );
}
