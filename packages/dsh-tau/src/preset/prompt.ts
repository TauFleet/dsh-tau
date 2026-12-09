/**
 * tau-prompt, the system prompt of a tau's session, as a dsh plugin that
 * dsh-tau's `tau` agent preset mounts, so it shapes only the prompts of the
 * sessions that preset makes. It tells the model where it works: its box, its
 * working directory there, /tau/workspace, and the tau's own directory,
 * /tau/self (../tau/layout.ts); how its run ends, and what its caller gets;
 * where tau's TAU.md and TAU_DEV.md are; and that the box README, which fleet's
 * gateway writes, says what services the box has and how to use them. For each
 * session, as its registry entry has it, it lists the run's files, each with
 * what to do with it, its kind, where the box has it and what `tau.json` says
 * it is.
 *
 * It leaves out the sections dsh writes for a person at the host, which are
 * false in a box, and dsh's identity, which the persona says in its place, and
 * all of dsh's runtime context, the host's; gives bash a description of what it
 * does in a box, in place of dsh's, which is the host's; says once what write
 * and edit each say, that a file is read first. Installed skill providers may
 * contribute skills even when the TAU brings none. It leaves out host tools,
 * which a
 * session may have from another bundle, since they work on the host: a tau's
 * session has its preset's tools alone, which work in its box, and runs taus
 * with the tau command, of dsh-tau's own service. And it shadows the skills of
 * tau's primers, which every session has (../primers/primers.ts), with skills
 * the model cannot load: a tau's session reads the primers in its box.
 * @module @sleepymug/dsh-tau/preset/prompt
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-skill';
import {RUN_CODE_NAME} from '@deepseek-ai/dsh-tools';
import type {
  AssembledSection,
  PromptAssembly,
} from '@deepseek-ai/dsh-system-prompt';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {DEV_PRIMER, FOLDERS, PRIMER, SELF} from '../tau/layout.ts';
import type {} from '../services.ts';
import type {TauBoxes} from '../tau/ports.ts';
import type {Entry} from '../tau/registry.ts';
import {SECTION_NAME as HOST_TAU_SECTION} from '../primers/plugin.ts';
import {PRIMERS} from '../primers/primers.ts';

export const name = 'tau-prompt';
export const inject: string[] = ['systemPrompt', 'tauBoxes', 'skills'];

/**
 * The sections about the host, by name: dsh's, the harness's identity, which
 * the persona says in its place, its checkout on the host, the web GUI at its
 * URL, the web UI's file cards and links, and `@` mentions as paths on it; and
 * dsh-tau's, of running TAUs from the host, which the preset's own says of
 * running them from the box.
 */
export const HOST_SECTIONS: ReadonlySet<string> = new Set([
  'harness:identity',
  'harness:source',
  'app:web-surface',
  'ui:deliverable-file-references',
  'context:file-reference',
  HOST_TAU_SECTION,
]);

/**
 * The runtime context dsh names a session's working directory with, the
 * host's, which suppressing runtime context keeps, as dsh requires it: the
 * preset's own, of the same name and empty, shadows it, so it says nothing.
 */
export const WORKING_DIRECTORY_CONTEXT = 'working-directory:current';

/**
 * Where the model works, how its run ends, and where tau's primers and the
 * box's README are, and when to read each, which follow the persona: what
 * every box has, and what the agent does every run, is the prompt's; what a
 * TAU is, the primers'; what the box's services are, the README's.
 */
export const WHERE: string =
  'You work in a container of your own, as root, with network access, which has Node.js and bash: the bash and file tools ' +
  `act on it. Your working directory is ${FOLDERS.replace}. The TAU's own directory, ${SELF}, ` +
  'holds its tau.json and what else it brings: read it, but do not change it.\n\n' +
  'This container is shared by the main agent and its authorized child sessions for this TAU run, not by unrelated tasks. ' +
  'Keep independent conversations and write only within your assigned responsibility. No human caller answers during the run. ' +
  'A child reports to its delegating agent; a child stopping does not finish the TAU. The main agent must collect delegated work ' +
  'before its final answer. The main agent’s final text and the declared out and replace files are what the caller gets; ' +
  'anything else in the container is scratch. Report missing evidence or inability to finish honestly.\n\n' +
  `Before you run a TAU, read ${PRIMER}, which says what a TAU takes, and what a run of one promises; before you make or change one, ` +
  `${DEV_PRIMER}. ${BOX_LAYOUT.readme} says what your container runs and has beside, what services it has, their commands, ` +
  'such as `tau`, which runs TAUs, and how your programs use them.';

/**
 * What write and edit each say, once: their tools refuse to change a file the
 * model has not read.
 */
export const READ_FIRST: string =
  'Read an existing file before you overwrite it with write or change it with edit, unless you wrote or edited it ' +
  'since; prefer edit for targeted changes.';

/**
 * What bash does in a box, in place of dsh's description, which is the host's.
 */
export const BASH: string =
  'Run a bash command (`bash -c`) in your container, and return its stdout and stderr. Each call runs in a fresh shell, ' +
  `in ${FOLDERS.replace} unless you pass \`workdir\`, so a \`cd\` lasts for its call alone. A command runs until it ends, so do not run ` +
  'one that waits for input or serves, or pass `timeoutMs`. Long output is truncated to its tail: write it to a file and read that ' +
  'instead. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a ' +
  'computed path you have not checked. An unset variable expands to an empty string, so guard variables in such paths with `${VAR:?}`.';

/** What bash's `timeoutMs` does in a box. */
export const BASH_TIMEOUT =
  'Kill the command after this many milliseconds; without it, the command runs until it ends.';

/**
 * The run's files, each with what to do with it, its kind, its place and what
 * it is; nothing for a run without files, or an entry without places.
 */
export function files({files}: Pick<Entry, 'files'>): string {
  const all = Object.entries(files);
  if (all.length === 0 || all.some(([, file]) => file.place === undefined)) {
    return '';
  }
  const kinds = {file: 'a file', dir: 'a directory'};
  const does = {
    in: 'to read, at',
    out: 'to leave at',
    replace: 'to change, at',
  };
  const has = (test: (file: Entry['files'][string]) => boolean): boolean =>
    all.some(([, file]) => test(file));
  const rules = [
    ...(has(file => file.mode !== 'in')
      ? [
          'The run fails unless each out and replace path holds what its line says when you stop.',
        ]
      : []),
    ...(has(file => file.mode !== 'in' && file.kind !== 'file')
      ? [
          "A directory you leave replaces your caller's whole: what you remove from it is removed there too.",
        ]
      : []),
  ];
  return [
    'Your files:',
    '',
    ...all.map(
      ([name, {mode, kind, place, description}]) =>
        `- \`${name}\`, ${kind === undefined ? 'a file or directory' : kinds[kind]} ${does[mode]} ${String(place)}${description === undefined ? '' : `: ${description}`}`,
    ),
    ...(rules.length === 0 ? [] : ['', rules.join(' ')]),
  ].join('\n');
}

/**
 * The prompt of a session, as dsh assembled it, as it is in a box; for a tau's
 * session, as its entry has the run.
 */
export function boxed(
  assembly: PromptAssembly,
  entry: Pick<Entry, 'files' | 'skills'> | undefined,
): PromptAssembly {
  const added: AssembledSection[] =
    entry === undefined
      ? []
      : [
          // The tau's descriptions are its author's, not prompt variables.
          {name: 'tau:files', text: files(entry), interpolate: false},
        ].filter(section => section.text !== '');
  const merged =
    assembly.sections.some(section => section.name === 'tool:write') &&
    assembly.sections.some(section => section.name === 'tool:edit');
  const sections = assembly.sections
    .filter(
      section =>
        !HOST_SECTIONS.has(section.name) &&
        !(merged && section.name === 'tool:edit'),
    )
    .map(section =>
      merged && section.name === 'tool:write'
        ? {...section, text: READ_FIRST}
        : section,
    );
  // After where the model works.
  const where = sections.findIndex(section => section.name === 'tau:where') + 1;
  return {
    ...assembly,
    sections: [...sections.slice(0, where), ...added, ...sections.slice(where)],
    // The TAU's own skill count does not describe the merged registry: host
    // plugins can contribute additional skills through independent providers.
    tools: assembly.tools.map(tool =>
      tool.name === 'bash' ? bash(tool) : tool,
    ),
  };
}

/** bash, described as it is in a box. */
function bash(
  tool: PromptAssembly['tools'][number],
): PromptAssembly['tools'][number] {
  const properties = (tool.parameters.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const {timeoutMs} = properties;
  return {
    ...tool,
    description:
      properties.run_in_background === undefined
        ? BASH
        : `${BASH} Use run_in_background for a managed background command in this same box; collect it with job_output and wait for it before completing your task. Do not detach unmanaged shell processes.`,
    parameters: {
      ...tool.parameters,
      properties:
        timeoutMs === undefined
          ? properties
          : {
              ...properties,
              timeoutMs: {...timeoutMs, description: BASH_TIMEOUT},
            },
    },
  };
}

export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'tau:where',
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 1,
    text: WHERE,
  });
  // dsh's runtime contexts are the host's: none reaches a tau's session, which
  // the persona and its sections tell where it is.
  ctx.systemPrompt.suppressRuntimeContext();
  ctx.systemPrompt.context({
    name: WORKING_DIRECTORY_CONTEXT,
    order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
    required: true,
    text: '',
  });
  const runs: TauBoxes = ctx.tauBoxes;
  // Prepended, so it sees the assembly once every other listener has had it.
  ctx.on(
    'system-prompt/assemble',
    async (_assembly, {agent}, next) => {
      const assembly = await next();
      const sessionId = agent?.session.header.id;
      if (sessionId === undefined || !runs.isTau(sessionId)) {
        return boxed(assembly, undefined);
      }
      return boxed(assembly, await runs.entry(sessionId));
    },
    {prepend: true},
  );
  // In the preset's layer, so they win over the host's, for its agents alone.
  for (const {name, description} of PRIMERS) {
    ctx.skills.register({
      name,
      description,
      source: 'runtime',
      content: '',
      invocation: {modelInvocable: false, userInvocable: false},
    });
  }
  // Hidden from every agent of the preset, so from each tau's session, as each
  // is registered: dsh mounts the preset as it starts, maybe before another
  // bundle registers its tool.
  ctx.inject(['tools'], inner => {
    const hidden = new Set<string>();
    const hide = (): void => {
      const names = inner.tools
        .schemas()
        .map(({name}) => name)
        .filter(name => name !== RUN_CODE_NAME && !hidden.has(name));
      if (names.length === 0) return;
      for (const name of names) {
        hidden.add(name);
      }
      inner.tools.restrict({deny: names});
    };
    inner.on('tools/change', hide);
    hide();
  });
}
