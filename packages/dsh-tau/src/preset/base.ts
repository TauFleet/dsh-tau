/**
 * The rows every harness's agent preset has beside its persona, its own
 * prompt and its box, as one row of the preset's: the system prompt in a box
 * (./prompt.ts), its run's section after the section its config's `after`
 * names; the box ready before each step (./reset.ts); the session's start on
 * its harness's model (./model.ts); the tools as they are, whatever the host
 * presents (dsh's DSH_TOOLS_MODE), so a program the model writes runs in the
 * box, with bash's `node`, not on the host, as PTC's run_code would; and
 * compaction, automatic, `/compact` and old tool-result pruning. It is a group
 * of dsh's loader, as ./box.ts is, which mounts these rows beside it, in the
 * preset's tree, so a preset has them in a row:
 *
 * ```yaml
 * - id: base
 *   name: '@sleepymug/dsh-tau/preset/base'
 *   config: {after: 'my-harness:where'}
 * ```
 * @module @sleepymug/dsh-tau/preset/base
 */

import type {Context} from '@deepseek-ai/cordis';
import {type EntryOptions, Group} from '@deepseek-ai/cordis-plugin-loader';
import type {Config as PromptConfig} from './prompt.ts';

/** What differs between the harnesses' presets: box-prompt's config. */
export type Config = PromptConfig;

/** The rows a preset's base with `config` has. */
export function rowsOf(config: Config = {}): EntryOptions[] {
  return [
    {id: 'box-prompt', name: '@sleepymug/dsh-tau/preset/prompt', config},
    {id: 'box-reset', name: '@sleepymug/dsh-tau/preset/reset'},
    {id: 'start-model', name: '@sleepymug/dsh-tau/preset/model'},
    {
      id: 'tool-presentation',
      name: '@deepseek-ai/dsh-agent-tool-presentation',
      config: {mode: 'native'},
    },
    {
      id: 'compaction',
      name: 'cordis:group',
      group: true,
      isolate: {compaction: true, toolResultPruner: true},
      config: [
        {id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic'},
        {id: 'command-compact', name: '@deepseek-ai/dsh-command-compact'},
        {
          id: 'tool-result-pruner',
          name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
          config: {thresholdChars: 8192, headChars: 4096, tailChars: 1024},
        },
      ],
    },
  ] as EntryOptions[];
}

/** The base of a preset, as a group of the preset's tree. */
class PresetBase extends Group {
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
export default PresetBase;
