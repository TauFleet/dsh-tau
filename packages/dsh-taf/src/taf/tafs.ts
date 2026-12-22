/**
 * The TAFs a user registered with dsh-taf, each one of its agents, by the name
 * it was registered as (docs/dsh-taf/taf/index.md): each kept as its
 * directory, `<user>/<name>/` in dsh-taf's `tafs` folder, read from its
 * archive as tau reads one, checked as it comes, and replacing a TAF
 * registered by that name whole. Each user has its own: a caller that reaches
 * dsh-taf's service runs its user's, a client its own, a box, or a run, its
 * owner's, or the run's user's; and registers and drops those whose cap it
 * holds (./harness.ts).
 * @module @sleepymug/dsh-taf/taf/tafs
 */

import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {AGENT_NAME, type Agent} from '@sleepymug/tau/api';
import {
  describeTaf,
  loadTaf,
  packTaf,
  type Taf,
  unpackTaf,
} from '@sleepymug/tau/taf';

/** The TAFs each user registered, by the user. */
export type TafStores = (user: string) => TafStore;

/**
 * Each user's TAFs, each in a folder of its own in `dir`, by its id, which
 * fleet's gateway gives as a name a folder can have.
 */
export function tafStores(dir: string): TafStores {
  return user => new TafStore(join(dir, user));
}

/** A user's TAFs registered, in their folder. */
export class TafStore {
  /** @param dir - the folder of the TAFs, made as the first is registered. */
  constructor(private readonly dir: string) {}

  /**
   * Keep the TAF `archive` carries as the agent `name`, replacing one kept by
   * that name; a TAF that breaks tau's spec is refused, `invalid_argument`.
   */
  async register(
    name: string,
    archive: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    // Read beside the TAFs, and moved in once whole: a name no TAF can have.
    const staging = await mkdtemp(join(this.dir, '.staging-'));
    try {
      try {
        await unpackTaf(archive, join(staging, 'taf'));
      } catch (error) {
        throw new ConnectError(
          `dsh-taf: the TAF ${name} is refused: ${error instanceof Error ? error.message : String(error)}`,
          Code.InvalidArgument,
        );
      }
      const at = join(this.dir, name);
      if (existsSync(at)) await rename(at, join(staging, 'replaced'));
      await rename(join(staging, 'taf'), at);
    } finally {
      await rm(staging, {recursive: true, force: true});
    }
  }

  /** Whether a TAF is kept as `name`. */
  has(name: string): boolean {
    return AGENT_NAME.test(name) && existsSync(join(this.dir, name));
  }

  /** Drop the TAF kept as `name`; one not kept is `not_found`. */
  async unregister(name: string): Promise<void> {
    const at = join(this.dir, name);
    if (!AGENT_NAME.test(name) || !existsSync(at)) throw noTaf(name);
    await rm(at, {recursive: true, force: true});
  }

  /** Every TAF kept, described as tau describes it, in the order of names. */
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
        const taf = this.find(name);
        return taf === undefined ? [] : [describeTaf(taf, name)];
      });
  }

  /** The TAF kept as `name`, described; one not kept is `not_found`. */
  describe(name: string): Agent {
    return describeTaf(this.get(name), name);
  }

  /** The archive of the TAF kept as `name`; one not kept is `not_found`. */
  archive(name: string): AsyncIterable<Uint8Array> {
    return packTaf(this.get(name));
  }

  /** The TAF kept as `name`; one not kept is `not_found`. */
  private get(name: string): Taf {
    const taf = this.find(name);
    if (taf === undefined) throw noTaf(name);
    return taf;
  }

  /** The TAF kept as `name`; undefined for none. */
  private find(name: string): Taf | undefined {
    const at = join(this.dir, name);
    return AGENT_NAME.test(name) && existsSync(at) ? loadTaf(at) : undefined;
  }
}

/** A refusal: no TAF is kept as `name`. */
function noTaf(name: string): ConnectError {
  return new ConnectError(
    `dsh-taf: no agent ${name}: no TAF is registered as ${name}`,
    Code.NotFound,
  );
}
