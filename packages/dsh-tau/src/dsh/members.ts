/** Trusted child-to-run membership; persisted separately from run entries. */
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, join} from 'node:path';
import type {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-agent-preset-registry';
import type {} from '@deepseek-ai/dsh-subagent';
import type {} from '@deepseek-ai/dsh-jobs';
import type {SessionId} from '@deepseek-ai/dsh-session';
import type {RunLifecycle} from '../tau/ports.ts';
import {memberBoxes} from '../tau/member-boxes.ts';
import {Queue} from '../util/queue.ts';
import type {} from '../services.ts';

/**
 * Only active roots admit new work; sealing is irreversible in this version.
 */
export type MemberState = 'active' | 'sealing' | 'closed';
interface Member {
  sessionId: string;
  parentId: string;
  rootId: string;
  preset: string;
}
interface JobTeardown {
  rootId: string;
  owner: string;
  jobId: string;
  awaited: boolean;
}
interface Snapshot {
  version: 1;
  members: Member[];
  states: Array<[string, MemberState]>;
  /** Optional for stores written before teardown history was introduced. */
  teardowns?: JobTeardown[];
}
/** Host-owned run storage and native lineage verification dependencies. */
export interface TauMembersDeps {
  roots: Pick<RunLifecycle, 'isTau' | 'entry'>;
  file: string;
  /** Native durable direct-child catalog, not header ancestry or cwd. */
  catalog: (parentId: string, childId: string) => Promise<boolean>;
  preset?: string;
}
/** Fresh child identity authenticated by the Host creation hook. */
export interface MemberAdmission {
  sessionId: string;
  parentId: string;
  preset: string;
  /** The Host supplies exact live ownership from agents.isOwnedBy(). */
  owned: boolean;
}

/**
 * Persistent facts are not permission grants until admission/restoration
 * checks.
 */
export class TauMembers {
  private readonly records = new Map<string, Member>();
  private readonly trusted = new Set<string>();
  private readonly states = new Map<string, MemberState>();
  private readonly teardowns = new Map<string, JobTeardown>();
  private evidenceWriteFailed = false;
  private readonly queue = new Queue();
  readonly preset: string;
  constructor(private readonly deps: TauMembersDeps) {
    this.preset = deps.preset ?? 'tau';
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.deps.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const data = JSON.parse(raw) as Snapshot;
    if (
      data.version !== 1 ||
      !Array.isArray(data.members) ||
      !Array.isArray(data.states)
    ) {
      throw new Error('invalid tau membership store');
    }
    for (const row of data.members) {
      if (
        ![row.sessionId, row.parentId, row.rootId, row.preset].every(
          x => typeof x === 'string' && x.length > 0,
        ) ||
        this.records.has(row.sessionId)
      ) {
        throw new Error('invalid tau membership record');
      }
      this.records.set(row.sessionId, row);
    }
    for (const [id, state] of data.states) {
      if (
        typeof id !== 'string' ||
        !['active', 'sealing', 'closed'].includes(state)
      ) {
        throw new Error('invalid tau membership state');
      }
      this.states.set(id, state);
    }
    if (data.teardowns !== undefined && !Array.isArray(data.teardowns)) {
      throw new Error('invalid tau teardown history');
    }
    for (const row of data.teardowns ?? []) {
      if (
        ![row.rootId, row.owner, row.jobId].every(
          value => typeof value === 'string' && value.length > 0,
        ) ||
        typeof row.awaited !== 'boolean'
      ) {
        throw new Error('invalid tau teardown record');
      }
      this.teardowns.set(
        JSON.stringify([row.rootId, row.owner, row.jobId]),
        row,
      );
    }
  }

  /**
   * Whether a persistent binding exists, including inactive/untrusted records.
   */
  has(sessionId: string): boolean {
    return this.records.has(sessionId);
  }

  /**
   * Find a known association even while sealed, for Host rejection guards only.
   */
  associatedRoot(sessionId: string): string | undefined {
    return this.deps.roots.isTau(sessionId)
      ? sessionId
      : this.records.get(sessionId)?.rootId;
  }

  /**
   * Enumerate durable owners for Host cleanup, including sealed/unrestored
   * members.
   * This list is not an authorization grant and remains useful after root
   * removal.
   */
  members(rootId: string): string[] {
    return [
      rootId,
      ...[...this.records.values()]
        .filter(
          record => record.rootId === rootId && record.sessionId !== rootId,
        )
        .map(record => record.sessionId),
    ];
  }

  /**
   * Synchronous world identity; restored records need independent verification.
   */
  rootOf(sessionId: string): string | undefined {
    const root = this.associatedRoot(sessionId);
    if (
      root === undefined ||
      !this.deps.roots.isTau(root) ||
      this.state(root) !== 'active'
    ) {
      return undefined;
    }
    return sessionId === root || this.trusted.has(sessionId) ? root : undefined;
  }

  state(rootId: string): MemberState {
    return this.states.get(rootId) ?? 'active';
  }

  async assertActive(rootId: string): Promise<void> {
    if (!this.deps.roots.isTau(rootId) || this.state(rootId) !== 'active') {
      throw new Error(`tau root ${rootId} is unavailable or closing`);
    }
    const entry = await this.deps.roots.entry(rootId);
    if (
      entry.ended !== undefined ||
      entry.releasedAt !== undefined ||
      entry.archivedAt !== undefined
    ) {
      throw new Error(
        `tau root ${rootId} has ended, been released or archived`,
      );
    }
    if (this.state(rootId) !== 'active') {
      throw new Error(`tau root ${rootId} is closing`);
    }
  }

  private checkPreset(preset: string): void {
    if (preset !== this.preset) {
      throw new Error(`tau child preset escape: ${preset}`);
    }
  }

  /** Fresh child: exact live ownership is required before any new grant. */
  async admit(input: MemberAdmission): Promise<void> {
    await this.queue.run(async () => {
      this.checkPreset(input.preset);
      if (
        !input.owned ||
        input.sessionId === input.parentId ||
        this.deps.roots.isTau(input.sessionId)
      ) {
        throw new Error('tau child has no valid live ownership');
      }
      const rootId = this.rootOf(input.parentId);
      if (rootId === undefined) {
        throw new Error('tau child parent has no active environment');
      }
      await this.assertActive(rootId);
      const existing = this.records.get(input.sessionId);
      if (existing !== undefined) {
        throw new Error(
          'tau child binding already exists; use verified restore',
        );
      }
      const record = {
        sessionId: input.sessionId,
        parentId: input.parentId,
        rootId,
        preset: input.preset,
      };
      this.records.set(input.sessionId, record);
      try {
        await this.save();
        await this.assertActive(rootId);
        this.trusted.add(input.sessionId);
      } catch (error) {
        this.trusted.delete(input.sessionId);
        // A failed write must not become an in-memory permission grant.
        this.records.delete(input.sessionId);
        throw error;
      }
    });
  }

  /**
   * Restore a known child; authenticate every persisted edge up to its root.
   */
  async restore(sessionId: string, preset: string): Promise<void> {
    await this.queue.run(async () => {
      this.checkPreset(preset);
      const first = this.records.get(sessionId);
      if (first === undefined) throw new Error('no saved tau child binding');
      await this.assertActive(first.rootId);
      const seen = new Set<string>();
      let current = sessionId;
      while (current !== first.rootId) {
        if (seen.has(current)) throw new Error('cyclic tau child lineage');
        seen.add(current);
        const record = this.records.get(current);
        if (
          record === undefined ||
          record.rootId !== first.rootId ||
          record.preset !== this.preset
        ) {
          throw new Error('inconsistent tau child lineage');
        }
        if (!(await this.deps.catalog(record.parentId, current))) {
          throw new Error('tau child is absent from native parent catalog');
        }
        current = record.parentId;
      }
      await this.assertActive(first.rootId);
      this.trusted.add(sessionId);
    });
  }

  /**
   * Capture teardown synchronously, before native owner cleanup removes the
   * job.
   */
  recordTeardown(
    owner: string,
    jobId: string,
    awaited: boolean,
  ): Promise<void> {
    const rootId = this.associatedRoot(owner);
    if (rootId === undefined) return Promise.resolve();
    const record = {rootId, owner, jobId, awaited};
    this.teardowns.set(JSON.stringify([rootId, owner, jobId]), record);
    return this.queue.run(async () => {
      try {
        await this.save();
      } catch (error) {
        this.evidenceWriteFailed = true;
        throw error;
      }
    });
  }

  /**
   * Delivery must not hide work killed and removed by native child teardown.
   */
  assertComplete(rootId: string): Promise<void> {
    return this.queue.run(async () => {
      if (this.evidenceWriteFailed) {
        throw new Error('tau teardown evidence could not be persisted');
      }
      const cancelled = [...this.teardowns.values()].filter(
        row => row.rootId === rootId,
      );
      if (cancelled.length > 0) {
        throw new Error(
          `tau run lost background work to owner teardown: ${cancelled.map(row => row.jobId).join(', ')}`,
        );
      }
    });
  }

  /**
   * Synchronously revoke admission before waiting for persistence or cleanup.
   */
  seal(rootId: string): Promise<void> {
    if (this.state(rootId) !== 'closed') this.states.set(rootId, 'sealing');
    return this.queue.run(() => this.save());
  }

  close(rootId: string): Promise<void> {
    this.states.set(rootId, 'closed');
    return this.queue.run(() => this.save());
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.deps.file), {recursive: true, mode: 0o700});
    const temporary = `${this.deps.file}.${randomUUID()}.tmp`;
    const snapshot: Snapshot = {
      version: 1,
      members: [...this.records.values()],
      states: [...this.states],
      teardowns: [...this.teardowns.values()],
    };
    await writeFile(temporary, `${JSON.stringify(snapshot)}\n`, {mode: 0o600});
    await rename(temporary, this.deps.file);
  }
}

export const name = 'tau-members';
export const inject: string[] = ['tauRuns'];
export interface Config {
  dshHome: string;
  preset?: string;
}

/**
 * Host-level guards apply even when an explicit child selects another preset.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!isAbsolute(config.dshHome)) {
    throw new Error('tau-members dshHome must be absolute');
  }
  const members = new TauMembers({
    roots: ctx.tauRuns,
    file: join(config.dshHome, 'tau', 'members.json'),
    preset: config.preset,
    catalog: async (parent, child) => {
      const subagents = ctx.get('subagents');
      if (subagents === undefined) {
        throw new Error('native subagent catalog unavailable');
      }
      return (await subagents.listChildren(parent as SessionId)).some(
        row => row.mode === 'continuable' && String(row.id) === child,
      );
    },
  });
  await members.load();
  ctx.provide('tauMembers', members);
  ctx.provide('tauBoxes', memberBoxes(ctx.tauRuns, members));
  // Subscribe before agents can own jobs; removal from jobs.list() must not
  // erase
  // evidence that a worker returned while its background work was still live.
  ctx.inject(['jobs'], inner => {
    const unsubscribe = inner.jobs.events.subscribe({owners: 'all'}, event => {
      if (
        event.type !== 'settled' ||
        event.cause !== 'teardown' ||
        event.job.owner === undefined
      ) {
        return;
      }
      void members
        .recordTeardown(
          String(event.job.owner),
          String(event.job.id),
          event.awaited,
        )
        .catch(() => {}); // assertComplete fails closed on persistence failure.
    });
    inner.effect(() => unsubscribe, 'tau job teardown evidence');
  });
  // Publish the filesystem-facing services before the agent/session stack
  // exists.
  // Its consumers may themselves be prerequisites of that stack.
  ctx.inject(['agents', 'agentPresets', 'subagents'], inner => {
    const presetOf = (agent: Agent): string =>
      inner.agentPresets.composedPreset(agent.ctx) ?? '';
    inner.on('agent/created', async ({agent}): Promise<undefined> => {
      const id = String(agent.session.header.id);
      if (inner.tauRuns.isTau(id)) {
        if (presetOf(agent) !== members.preset) {
          throw new Error('tau root preset escape');
        }
        await members.assertActive(id);
        return;
      }
      if (members.has(id)) {
        await members.restore(id, presetOf(agent));
        return;
      }
      const parentId = agent.session.header.parentSession;
      if (
        parentId === undefined ||
        members.associatedRoot(String(parentId)) === undefined
      ) {
        return;
      }
      const parent = inner.agents.get(parentId);
      await members.admit({
        sessionId: id,
        parentId: String(parentId),
        preset: presetOf(agent),
        owned:
          parent !== undefined &&
          inner.agents.isOwnedBy(agent.session.header.id, parent),
      });
    });
    inner.on(
      'agent/pre-step',
      async ({agent}, next) => {
        const id = String(agent.session.header.id);
        const root = members.associatedRoot(id);
        const parent = agent.session.header.parentSession;
        if (
          root !== undefined ||
          (parent !== undefined &&
            members.associatedRoot(String(parent)) !== undefined)
        ) {
          if (
            presetOf(agent) !== members.preset ||
            root === undefined ||
            members.rootOf(id) === undefined
          ) {
            throw new Error('tau session has no authorized shared environment');
          }
          await members.assertActive(root);
        }
        return next();
      },
      {prepend: true},
    );
  });
}
