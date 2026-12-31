/**
 * box-prompt, the system prompt of a run's session, in its box, as a dsh plugin
 * that a harness's agent preset mounts, so it shapes only the prompts of the
 * sessions that preset makes. It tells the model where it works: its box, and
 * that the box's README, which fleet's gateway writes, says what services the
 * box has and how to use them; how its run ends, and what its caller gets;
 * and, for each session, as its registry entry has it, the agent's working
 * directory and the run's files, each with what to do with it, its kind,
 * where the box has it and what the agent's description says it is.
 *
 * It leaves out the sections dsh writes for a person at the host, which are
 * false in a box, and dsh's identity, which the preset's persona says in its
 * place, and all of dsh's runtime context, the host's; and says once what
 * write and edit each say, that a file is read first. It leaves out the
 * host's tools, which a session may have from another bundle, since they work
 * on the host, and the host's skills, whose files are the host's: a run's
 * session has its preset's tools and skills alone, which work in its box.
 * @module @sleepymug/dsh-tau/preset/prompt
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {SkillCandidate, SkillSummary} from '@deepseek-ai/dsh-skill';
import {createScope, scopeOf} from '@deepseek-ai/dsh-scope';
import {NativeToolRegistry} from '@deepseek-ai/dsh-tools/pipeline';
import type {
  AssembledSection,
  PromptPresentation,
} from '@deepseek-ai/dsh-system-prompt';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {hasOutput} from '@sleepymug/tau/api';
import type {} from '../services.ts';
import type {RunBoxes} from '../runs/ports.ts';
import type {RunEntry} from '../runs/registry.ts';

export const name = 'box-prompt';
export const inject: string[] = ['systemPrompt', 'tauRuns'];

export interface Config {
  /**
   * The section the run's own, its working directory and its files, follows;
   * `box:where` by default.
   */
  after?: string;
}

/** The section of where the model works and how its run ends, by its name. */
export const WHERE_SECTION = 'box:where';

/** The section of the run's working directory and files, by its name. */
export const RUN_SECTION = 'box:run';

/**
 * The sections about the host, by name, dsh's: the harness's identity, which
 * the persona says in its place, its checkout on the host, the web GUI at its
 * URL, the web UI's file cards and links, and `@` mentions as paths on it.
 */
export const HOST_SECTIONS: ReadonlySet<string> = new Set([
  'harness:identity',
  'harness:source',
  'app:web-surface',
  'ui:deliverable-file-references',
  'context:file-reference',
]);

/**
 * The runtime context dsh names a session's working directory with, the
 * host's, which suppressing runtime context keeps, as dsh requires it: the
 * preset's own, of the same name and empty, shadows it, so it says nothing.
 */
export const WORKING_DIRECTORY_CONTEXT = 'working-directory:current';

/** Where the box's README is, and what it says. */
const README =
  `${BOX_LAYOUT.readme} says what your container runs and has beside, what services it has, their commands, ` +
  'and how your programs use them.';

/**
 * Where the model works, how its run ends, and where the box's README is, and
 * when to read it, which follow the persona: what every box has, and what the
 * agent does every run, is the prompt's; what the box's services are, the
 * README's.
 */
export const WHERE: string =
  'You work in a container of your own, as root, with network access, which has Node.js and bash: the bash and file tools ' +
  'act on it.\n\n' +
  'No one answers you during the run, so finish the task on your own. When you stop, with no subagent you started still ' +
  'working, the run ends, and your last message is the text your caller gets: make it your answer, and say there if you ' +
  'could not do the task. Your caller gets that text and your out and replace files; anything else you write in the ' +
  'container is discarded.\n\n' +
  README;

/**
 * Where a member of a run works, a session a run's session started, as a
 * subagent, or a member did, and how its work ends, in place of
 * {@link WHERE}: in the run's box, with the run's other sessions.
 */
export const MEMBER_WHERE: string =
  'You work in a container, as root, with network access, which has Node.js and bash: the bash and file tools act on ' +
  'it, which you share with the run you are a subagent of: what you leave in it, the agent that started you and the ' +
  'other agents of the run see.\n\n' +
  'Only the agent that started you answers you, so finish your task on your own. When you stop, your last message is ' +
  'what it gets: make it your answer, and say there if you could not do the task.\n\n' +
  README;

/**
 * What write and edit each say, once: their tools refuse to change a file the
 * model has not read.
 */
export const READ_FIRST: string =
  'Read an existing file before you overwrite it with write or change it with edit, unless you wrote or edited it ' +
  'since; prefer edit for targeted changes.';

/**
 * The run's working directory, and its files, each with what to do with it,
 * its kind, its place and what it is.
 */
export function runText({cwd, files}: Pick<RunEntry, 'cwd' | 'files'>): string {
  const where = `Your working directory is ${cwd}.`;
  const all = Object.entries(files);
  if (all.length === 0) return where;
  const lines = all.map(([name, file]) => fileLine(name, file));
  const text = [where, '', 'Your files:', '', ...lines];
  const rules = rulesOf(Object.values(files));
  if (rules.length > 0) text.push('', rules.join(' '));
  return text.join('\n');
}

type RunFile = RunEntry['files'][string];

const KINDS = {file: 'a file', dir: 'a directory'};

const DOES = {
  in: 'to read, at',
  out: 'to leave at',
  replace: 'to change, at',
};

function fileLine(
  name: string,
  {mode, kind, place, description}: RunFile,
): string {
  const what = kind === undefined ? 'a file or directory' : KINDS[kind];
  const line = `- \`${name}\`, ${what} ${DOES[mode]} ${place}`;
  return description === undefined ? line : `${line}: ${description}`;
}

/**
 * The places of the files given as references that the agent changes, each
 * mounted there: what they name is changed as the agent changes it.
 */
export function mountedToChange(
  files: ReadonlyArray<Pick<RunFile, 'mode' | 'ref' | 'place'>>,
): string[] {
  return files
    .filter(({mode, ref}) => mode !== 'in' && ref !== undefined)
    .map(({place}) => place);
}

/** The rules of what a run leaves, as its files' modes and kinds need them. */
function rulesOf(files: readonly RunFile[]): string[] {
  const left = files.filter(hasOutput);
  const rules: string[] = [];
  if (left.length > 0) {
    rules.push(
      'The run fails unless each out and replace path holds what its line says when you stop.',
    );
  }
  if (left.some(file => file.kind !== 'file')) {
    rules.push(
      "A directory you leave replaces your caller's whole: what you remove from it is removed there too.",
    );
  }
  const live = mountedToChange(files);
  if (live.length > 0) {
    rules.push(
      `What you change in ${live.join(' and ')} is changed for your caller as you change it, and stays so if you ` +
        'fail: it is mounted there, so change what it holds, and do not remove or rename the directory itself.',
    );
  }
  return rules;
}

/** The provider of the preset's skills that hide the host's, by its name. */
export const HOST_SKILLS = 'tau-host-skills';

/**
 * The host's skills, as the preset's own hide them: one of the same name for
 * each, which no one may load, last among the preset's, so that a skill the
 * preset has of its own wins.
 */
export function hiding(host: readonly SkillSummary[]): SkillCandidate[] {
  return host.map(({name, description}) => ({
    name,
    description,
    source: 'runtime',
    provider: HOST_SKILLS,
    invocation: {modelInvocable: false, userInvocable: false},
    rank: Number.MAX_SAFE_INTEGER,
    locator: undefined,
  }));
}

/**
 * The prompt of a session, as dsh assembled it, as it is in a box; for a run's
 * session, as its entry has the run, its own section, whose order, by which dsh
 * sorts them, is next after `after`'s; for a
 * member of a run, where it works in place of {@link WHERE}, and its working
 * directory alone after `after`, the run's files being its run's session's.
 */
export function boxed(
  assembly: PromptPresentation,
  entry: Pick<RunEntry, 'cwd' | 'files'> | undefined,
  after: string = WHERE_SECTION,
  member = false,
): PromptPresentation {
  const sections = boxSections(assembly.sections, member);
  if (entry !== undefined) {
    const place = assembly.sections.find(section => section.name === after);
    sections.push({
      name: RUN_SECTION,
      // Between `after`'s and the next, each a whole number.
      order: (place?.order ?? 0) + 0.5,
      text: member ? `Your working directory is ${entry.cwd}.` : runText(entry),
      // The descriptions are the agent's author's, not prompt variables.
      interpolate: false,
    });
  }
  return {...assembly, sections};
}

/**
 * dsh's sections and the preset's, as they are in a box: without the host's,
 * where a member works in place of {@link WHERE}, and what write and edit each
 * say, once, in write's.
 */
function boxSections(
  sections: readonly AssembledSection[],
  member: boolean,
): AssembledSection[] {
  const names = new Set(sections.map(section => section.name));
  const merged = names.has('tool:write') && names.has('tool:edit');
  const kept = sections.filter(
    ({name}) => !HOST_SECTIONS.has(name) && !(merged && name === 'tool:edit'),
  );
  return kept.map(section => {
    if (merged && section.name === 'tool:write') {
      return {...section, text: READ_FIRST};
    }
    if (member && section.name === WHERE_SECTION) {
      return {...section, text: MEMBER_WHERE};
    }
    return section;
  });
}

/**
 * Give the preset's agents the preset's tools alone, as they are, whatever the
 * host presents, as with PTC's `run_code`, whose programs run on the host:
 * each tool registered for every agent, such as another bundle's, is hidden
 * from them as it is registered, since dsh mounts the preset as it starts,
 * maybe before another bundle registers its tool.
 */
function hideHostTools(ctx: Context): void {
  const preset = scopeOf(ctx);
  ctx.tools.setRoot(new NativeToolRegistry());
  // What every agent has, as one of no preset sees it, natively presented, so
  // each tool by its name, whatever the host presents.
  const host = {};
  createScope(ctx, host).ctx.tools.setRoot(new NativeToolRegistry());
  let hidden: readonly string[] = [];
  let lift: (() => void) | undefined;
  const hide = (): void => {
    // Not one the preset has of its own by the name, which a restriction would
    // take from its agents too, and which they have in the host's place.
    const names = ctx.tools
      .getAll(host)
      .filter(tool => {
        const its = ctx.tools.get(tool.name, preset);
        return its === undefined || its === tool;
      })
      .map(({name}) => name);
    if (
      names.length === hidden.length &&
      names.every(name => hidden.includes(name))
    ) {
      return;
    }
    // First, as a restriction changes the tools, and so calls this again.
    hidden = names;
    const lifted = lift;
    lift = names.length === 0 ? undefined : ctx.tools.restrict({deny: names});
    lifted?.();
  };
  ctx.on('tools/change', hide);
  hide();
}

export function apply(ctx: Context, config: Config): void {
  const after = config?.after ?? WHERE_SECTION;
  ctx.systemPrompt.section({
    name: WHERE_SECTION,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 1,
    text: WHERE,
  });
  // dsh's runtime contexts are the host's: none reaches a run's session, which
  // the persona and its sections tell where it is.
  ctx.systemPrompt.suppressRuntimeContext();
  ctx.systemPrompt.context({
    name: WORKING_DIRECTORY_CONTEXT,
    order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
    required: true,
    text: '',
  });
  const runs: RunBoxes = ctx.tauRuns;
  // Prepended, so it sees the assembly once every other listener has had it.
  ctx.on(
    'system-prompt/assemble',
    async (_assembly, {agent}, next) => {
      const assembly = await next();
      const sessionId = agent?.session.header.id;
      const run = sessionId === undefined ? undefined : runs.runOf(sessionId);
      if (run === undefined) return boxed(assembly, undefined, after);
      return boxed(assembly, await runs.entry(run), after, run !== sessionId);
    },
    {prepend: true},
  );
  ctx.inject(['tools'], hideHostTools);
  // The host's skills, the global layer's, hidden from the preset's agents by
  // skills of the preset's layer of the same name, which the nearest layer's
  // win: their files are the host's.
  ctx.inject(['skills'], inner => {
    inner.skills.registerProvider(() => ({
      name: HOST_SKILLS,
      list: async ({cwd, signal}) =>
        hiding(await inner.skills.list({cwd, signal})),
      get: async () => undefined,
    }));
  });
}
