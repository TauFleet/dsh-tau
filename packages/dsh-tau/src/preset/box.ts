/**
 * box-world, the box a harness's agent preset works in, as one row of the
 * preset's: the box world's file system and subprocess runtime
 * (../world/box-fs.ts, ../world/box-subprocess.ts), in a group that isolates
 * `fs`, `subprocess` and `shell`, so that only the tools in it work in the box;
 * bash, as it is in a box (./tool-bash.ts), and dsh's file tools; and, as its
 * config asks, bash's background jobs and their tools, subagents, each a member
 * of the run, working in its box, and skills read from folders of the box,
 * with the tool that loads one; then the harness's own rows, which work in the
 * box too. It is a group of dsh's loader, which mounts these rows beside it,
 * in the preset's tree, as the rows a preset declares are, so a preset has the
 * box in a row:
 *
 * ```yaml
 * - id: box
 *   name: '@sleepymug/dsh-arun/preset/box'
 *   config: {background: true, subagents: true, skills: [/opt/skills]}
 * ```
 * @module @sleepymug/dsh-arun/preset/box
 */

import type {Context} from '@deepseek-ai/cordis';
import {type EntryOptions, Group} from '@deepseek-ai/cordis-plugin-loader';

/** What a preset's box has, beside its file system, bash and file tools. */
export interface Config {
  /**
   * bash's background jobs, a long command run as a job, and `job_output`,
   * `job_list` and `job_kill`.
   */
  background?: boolean;
  /**
   * `subagent`, a child of a context of its own, a session of the preset, a
   * member of the run, and `send_message`, `interrupt_agent` and
   * `wait_agent`.
   */
  subagents?: boolean;
  /**
   * Folders of the box the skills are read from, and `skill`, which loads
   * one.
   */
  skills?: string[];
  /** The harness's own rows, which work in the box too, after these. */
  plugins?: EntryOptions[];
}

/** A row, as the preset's tree has it. */
function row(id: string, name: string, config?: unknown): EntryOptions {
  return (
    config === undefined ? {id, name} : {id, name, config}
  ) as EntryOptions;
}

/** The rows a box with `config` has: one group, isolating the box. */
export function rowsOf(config: Config = {}): EntryOptions[] {
  const {background = false, subagents = false, skills, plugins = []} = config;
  const rows = [
    row('box-fs', '@sleepymug/dsh-arun/world/box-fs'),
    row('box-subprocess', '@sleepymug/dsh-arun/world/box-subprocess'),
    // A command runs until it ends, as long as Node can wait, unless the
    // model gives it a timeout.
    row('box-bash-local', '@deepseek-ai/dsh-bash-local', {
      timeoutMs: 2147483647,
      maxTimeoutMs: 2147483647,
    }),
    // A command past its timeout is killed, not moved to the background.
    row('box-tool-bash', '@sleepymug/dsh-arun/preset/tool-bash', {
      enableRunInBackground: background,
      promoteOnTimeout: false,
    }),
    row('box-tool-fs', '@deepseek-ai/dsh-tool-fs'),
  ];
  if (background) rows.push(row('box-tool-jobs', '@deepseek-ai/dsh-tool-jobs'));
  if (subagents) {
    rows.push(
      row('box-tool-subagent', '@deepseek-ai/dsh-tool-subagent', {
        provider: 'spawn',
        toolName: 'subagent',
      }),
      row(
        'box-tool-subagent-control',
        '@deepseek-ai/dsh-tool-subagent-control',
      ),
    );
  }
  if (skills !== undefined) {
    // The box's own, and no host watcher, as none of the paths are the
    // host's.
    rows.push(
      row('box-skills', '@deepseek-ai/dsh-skill-filesystem', {
        providerName: 'box',
        includeDefaultRoots: false,
        customSkillDirs: skills,
        watch: false,
      }),
      row('box-tool-skill', '@deepseek-ai/dsh-tool-skill'),
    );
  }
  const world: EntryOptions = {
    id: 'box-world',
    name: 'cordis:group',
    group: true,
    isolate: {fs: true, subprocess: true, shell: true},
    config: [...rows, ...plugins],
  };
  return [world];
}

/** The box of a preset, as a group of the preset's tree. */
class BoxWorld extends Group {
  constructor(ctx: Context, config: Config) {
    super(ctx, rowsOf(config));
  }

  /** Mount the rows of a config, as when it changes. */
  override update(config: EntryOptions[] | Config): Promise<void> {
    return super.update(Array.isArray(config) ? config : rowsOf(config));
  }
}

// dsh's loader takes a group as a module's default export, its class.
// eslint-disable-next-line no-restricted-syntax
export default BoxWorld;
