import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {bindScopeParent, createScope} from '@deepseek-ai/dsh-scope';
import {SkillRegistry, isModelInvocable} from '@deepseek-ai/dsh-skill';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {
  AssembleContext,
  PromptAssembly,
} from '@deepseek-ai/dsh-system-prompt';
import {ToolRuntime, defineContentToolFixture} from '@deepseek-ai/dsh-tools';
import * as tauPrompt from './prompt.ts';
import type {Entry} from '../tau/registry.ts';
import type {TauRuns} from '../tau/runs.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

type Run = Pick<Entry, 'files' | 'skills'>;

/**
 * A context with the prompt plugin, and the one tau's session `SESSION`, whose
 * run `run` has.
 */
async function prompted(run: Partial<Run> = {}): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  const entry: Run = {files: {}, ...run};
  ctx.provide('tauBoxes', {
    isTau: (sessionId: string) => sessionId === SESSION,
    entry: async () => entry,
  } as unknown as TauRuns);
  await ctx.plugin(tauPrompt);
  return ctx;
}

/** The assembly for an agent of a session. */
function forSession(sessionId: string): AssembleContext {
  return {
    agent: {session: {header: {id: sessionId}}},
  } as unknown as AssembleContext;
}

test("a tau's prompt says where the model works, how its run ends and where tau's primers are, and leaves out the sections about the host, dsh's and dsh-tau's, and dsh's runtime contexts", async () => {
  const ctx = await prompted();
  const section = (
    name: string,
    order: Parameters<typeof ctx.systemPrompt.getSectionOrder>[0],
    text: string,
  ): void => {
    ctx.systemPrompt.section({
      name,
      order: ctx.systemPrompt.getSectionOrder(order),
      text,
    });
  };
  section('harness:source', 'HARNESS_SOURCE', 'The checkout is at /host/dsh.');
  section('tau:host', 'TOOL_SUBAGENT', 'Run TAUs with `tau run` in bash.');
  section('tool:bash', 'TOOL_BASH', 'Check the exit code.');
  section(
    'tool:write',
    'TOOL_WRITE',
    'Read an existing file before overwriting it.',
  );
  section('tool:edit', 'TOOL_EDIT', 'Read a file before editing it.');
  ctx.systemPrompt.context({
    name: 'sandbox:policy',
    order: ctx.systemPrompt.getContextOrder('SANDBOX_POLICY'),
    text: 'Current DSH file policy: danger-full-access.',
  });
  ctx.systemPrompt.context({
    name: 'approval:policy',
    order: ctx.systemPrompt.getContextOrder('APPROVAL_POLICY'),
    text: 'Approval prompts are disabled.',
  });
  ctx.systemPrompt.context({
    name: 'harness:source',
    order: ctx.systemPrompt.getContextOrder('HARNESS_SOURCE'),
    text: 'Current DeepSeek Harness implementation checkout: "/host/dsh".',
  });
  const {sections, contexts} = await ctx.systemPrompt.assemble(
    forSession(SESSION),
  );
  assert.deepEqual(
    contexts.map(({name, text}) => ({name, text})),
    [{name: 'working-directory:current', text: ''}],
  );
  assert.deepEqual(
    sections
      .map(section => section.name)
      .filter(
        name =>
          name !== 'deployment:persona-prefix' &&
          name !== 'deployment:persona-suffix',
      ),
    ['tau:where', 'tool:bash', 'tool:write'],
  );
  const where =
    sections.find(section => section.name === 'tau:where')?.text ?? '';
  assert.equal(where, tauPrompt.WHERE);
  assert.match(
    where,
    /^You work in a container of your own, as root, with network access, which has Node.js and bash: .* Your working directory is \/tau\/workspace\. The TAU's own directory, \/tau\/self, /u,
  );
  assert.match(where, /A child stopping does not finish the TAU/iu);
  assert.match(where, /The main agent must collect delegated work/iu);
  assert.match(
    where,
    /Before you run a TAU, read \/tau\/TAU\.md, .*; before you make or change one, \/tau\/TAU_DEV\.md\. \/fleet\/README\.md says what your container runs and has beside, what services it has, their commands, such as `tau`, which runs TAUs, and how your programs use them\.$/u,
  );
  assert.equal(
    sections.find(section => section.name === 'tool:write')?.text,
    tauPrompt.READ_FIRST,
  );
});

test("a tau's prompt lists the run's files, each with what to do with it, its kind, its place and what it is, after where the model works", async () => {
  const ctx = await prompted({
    files: {
      list: {
        mode: 'in',
        kind: 'file',
        base: 'list.txt',
        description: 'The list, {{one}} a line.',
        place: '/tau/in/list.txt',
      },
      site: {
        mode: 'replace',
        kind: 'dir',
        base: 'site',
        description: 'The pages.',
        place: '/tau/workspace/site',
      },
      extra: {mode: 'out', base: 'extra', place: '/tau/out/extra'},
    },
  });
  const {sections} = await ctx.systemPrompt.assemble(forSession(SESSION));
  const names = sections.map(section => section.name);
  assert.equal(names.indexOf('tau:files'), names.indexOf('tau:where') + 1);
  assert.equal(
    sections.find(section => section.name === 'tau:files')?.text,
    [
      'Your files:',
      '',
      '- `list`, a file to read, at /tau/in/list.txt: The list, {{one}} a line.',
      '- `site`, a directory to change, at /tau/workspace/site: The pages.',
      '- `extra`, a file or directory to leave at /tau/out/extra',
      '',
      'The run fails unless each out and replace path holds what its line says when you stop. ' +
        "A directory you leave replaces your caller's whole: what you remove from it is removed there too.",
    ].join('\n'),
  );
  // Only the rules of the modes the run has.
  assert.equal(
    tauPrompt.files({
      files: {
        list: {
          mode: 'in',
          kind: 'file',
          base: 'list.txt',
          place: '/tau/in/list.txt',
        },
      },
    }),
    'Your files:\n\n- `list`, a file to read, at /tau/in/list.txt',
  );
  // A run without files, and an entry written before the box reported places,
  // get none.
  assert.equal(tauPrompt.files({files: {}}), '');
  assert.equal(
    tauPrompt.files({
      files: {list: {mode: 'in', kind: 'file', base: 'list.txt'}},
    }),
    '',
  );
});

test('in a box, bash describes its environment and skill stays available for installed providers even when the TAU brings no skills', () => {
  const tool = (
    name: string,
    properties: Record<string, unknown> = {},
  ): PromptAssembly['tools'][number] => ({
    name,
    description: `dsh's ${name}.`,
    parameters: {type: 'object', properties},
  });
  const assembly: PromptAssembly = {
    sections: [],
    contexts: [],
    variables: {},
    tools: [
      tool('bash', {
        command: {type: 'string'},
        timeoutMs: {
          type: 'number',
          description: 'The executor applies its configured default and cap.',
        },
      }),
      tool('skill'),
      tool('read'),
    ],
  };
  const {tools} = tauPrompt.boxed(assembly, {files: {}, skills: []});
  assert.deepEqual(
    tools.map(({name}) => name),
    ['bash', 'skill', 'read'],
  );
  assert.equal(tools[0]?.description, tauPrompt.BASH);
  assert.deepEqual(tools[0]?.parameters, {
    type: 'object',
    properties: {
      command: {type: 'string'},
      timeoutMs: {type: 'number', description: tauPrompt.BASH_TIMEOUT},
    },
  });
  assert.equal(tools[1]?.description, "dsh's skill.");
  assert.equal(tools[2]?.description, "dsh's read.");
  // Task-owned skills are not the only source of skills in the merged registry.
  assert.deepEqual(
    tauPrompt
      .boxed(assembly, {files: {}, skills: ['greet']})
      .tools.map(({name}) => name),
    ['bash', 'skill', 'read'],
  );
  assert.deepEqual(
    tauPrompt.boxed(assembly, {files: {}}).tools.map(({name}) => name),
    ['bash', 'skill', 'read'],
  );
});

test("the preset shadows the skills of tau's primers, which the host has, for its agents alone, which cannot load them", async () => {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  ctx.provide('tauBoxes', {
    isTau: () => true,
    entry: async () => ({files: {}}),
  } as unknown as TauRuns);
  ctx.skills.register({
    name: 'tau',
    description: 'TAU.md.',
    source: 'bundled',
    content: '# TAU',
  });
  ctx.skills.register({
    name: 'tau-dev',
    description: 'TAU_DEV.md.',
    source: 'bundled',
    content: '# Making a TAU',
  });
  const preset = {preset: 'tau'};
  await createScope(ctx, preset).ctx.plugin(tauPrompt);
  const agent = {agent: "a tau's"};
  bindScopeParent(agent, preset);
  const invocable = async (scope: object): Promise<string[]> =>
    (await ctx.skills.list({scope}))
      .filter(isModelInvocable)
      .map(({name}) => name);
  assert.deepEqual(await invocable(agent), []);
  assert.deepEqual(await invocable({agent: 'another'}), ['tau', 'tau-dev']);
});

test("the preset hides the host's tools, such as another bundle's, from each of its agents, and from no other, as each is registered", async () => {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  await ctx.plugin(ToolRuntime, {});
  ctx.provide('tauBoxes', {
    isTau: () => true,
    entry: async () => ({files: {}}),
  } as unknown as TauRuns);
  const tool = (name: string): Parameters<typeof ctx.tools.register>[0] =>
    defineContentToolFixture({
      name,
      description: 'A tool.',
      parameters: {},
      execute: async () => [],
    });
  ctx.tools.register(tool('web_fetch'));
  const preset = {preset: 'tau'};
  const presetCtx = createScope(ctx, preset).ctx;
  await presetCtx.plugin(tauPrompt);
  // The preset's own, and one registered after the preset is mounted, as dsh
  // may mount it first.
  await presetCtx.plugin({
    inject: ['tools'],
    apply: (inner: Context) => {
      inner.tools.register(tool('bash'));
    },
  });
  ctx.tools.register(tool('host_tool'));
  const agent = {agent: "a tau's"};
  bindScopeParent(agent, preset);
  assert.deepEqual(
    ctx.tools.schemas(agent).map(({name}) => name),
    ['bash'],
  );
  assert.deepEqual(
    ctx.tools
      .schemas({agent: 'another'})
      .map(({name}) => name)
      .sort(),
    ['host_tool', 'web_fetch'],
  );
});
