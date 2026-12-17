/**
 * dsh's tool-bash, as a harness's agent preset's `box` group mounts it: bash,
 * described as it is in a box. dsh's description is the host's, of its file
 * sandbox, its `$DSH_*` variables and its spill files, none of which a box has,
 * and a tool's declaration is its provider's alone, so this plugin is
 * tool-bash, whose `bash` it registers with a description of its own: a fresh
 * shell in the agent's working directory, a command that runs until it ends,
 * unless given `timeoutMs`, and, with `run_in_background`, a job.
 * @module @sleepymug/dsh-arun/preset/tool-bash
 */

import type {Context} from '@deepseek-ai/cordis';
import * as toolBash from '@deepseek-ai/dsh-tool-bash';
import type {ToolDefinition} from '@deepseek-ai/dsh-tools';

export const name = 'box-tool-bash';
export const inject: string[] = toolBash.inject;
export const Config: typeof toolBash.Config = toolBash.Config;

/** What bash does in a box, in place of dsh's, which is the host's. */
export const BASH: string =
  'Run a bash command (`bash -c`) in your container, and return its stdout and stderr. Each call runs in a fresh shell, ' +
  'in your working directory unless you pass `workdir`, so a `cd` lasts for its call alone. Long output is truncated to its ' +
  'tail: write it to a file and read that instead. Before any delete or move, verify that the resolved absolute target path ' +
  'is the intended one; never run it against a computed path you have not checked. An unset variable expands to an empty ' +
  'string, so guard variables in such paths with `${VAR:?}`.';

/** What bash adds, as it runs a command in the foreground alone. */
export const FOREGROUND: string =
  'A command runs until it ends, so do not run one that waits for input or serves, or pass `timeoutMs`.';

/** What bash adds, as it runs a command in the background too. */
export const BACKGROUND: string =
  'A command runs until it ends, so do not run one that waits for input, or pass `timeoutMs`; run a long one with ' +
  '`run_in_background`, as a job, whose output job_output gives.';

/** What bash's `timeoutMs` does in a box, which kills the command. */
export const BASH_TIMEOUT =
  'Kill the command after this many milliseconds; without it, the command runs until it ends.';

/** bash, as dsh's tool-bash declares it, described as it is in a box. */
export function boxed(tool: ToolDefinition, promote: boolean): ToolDefinition {
  const properties = (tool.parameters.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const {timeoutMs} = properties;
  const background = 'run_in_background' in properties;
  return {
    ...tool,
    description: `${BASH} ${background ? BACKGROUND : FOREGROUND}`,
    parameters: {
      ...tool.parameters,
      properties:
        timeoutMs === undefined || promote
          ? properties
          : {
              ...properties,
              timeoutMs: {...timeoutMs, description: BASH_TIMEOUT},
            },
    },
  };
}

export function apply(ctx: Context, config: toolBash.Config): void {
  const {tools} = ctx;
  const promote = config.promoteOnTimeout ?? true;
  // tool-bash registers through `ctx.tools` alone; its other calls are the
  // context's own.
  const shim: Context = Object.create(ctx, {
    tools: {
      value: Object.create(tools, {
        register: {
          value: (
            definition: ToolDefinition,
            options?: Parameters<typeof tools.register>[1],
          ) =>
            tools.register(
              definition.name === 'bash'
                ? boxed(definition, promote)
                : definition,
              options,
            ),
        },
      }),
    },
  });
  toolBash.apply(shim, config);
}
