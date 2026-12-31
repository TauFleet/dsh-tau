import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {MemorySessionDataService} from '@deepseek-ai/dsh-agent-loop-testkit';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {bindScopeParent, createScope} from '@deepseek-ai/dsh-scope';
import {SkillRegistry, isModelInvocable} from '@deepseek-ai/dsh-skill';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {AssembleContext} from '@deepseek-ai/dsh-system-prompt';
import {ToolRuntime, defineTool} from '@deepseek-ai/dsh-tools';
import {NativeToolRegistry} from '@deepseek-ai/dsh-tools/pipeline';
import * as boxPrompt from './prompt.ts';
import type {RunEntry} from '../runs/registry.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

type Run = Pick<RunEntry, 'cwd' | 'files'>;

/**
 * A context with the prompt plugin, given `config`, and the one run's session
 * `SESSION`, whose run `run` has.
 */
async function prompted(
  run: Partial<Run> = {},
  config: boxPrompt.Config = {},
): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  const entry: Run = {cwd: '/run/work', files: {}, ...run};
  ctx.provide('tauRuns', {
    runOf: (sessionId: string) =>
      sessionId === SESSION ? sessionId : undefined,
    entry: async () => entry,
  } as unknown as Context['tauRuns']);
  await ctx.plugin(boxPrompt, config);
  return ctx;
}

/** The assembly for an agent of a session. */
function forSession(sessionId: string): AssembleContext {
  return {
    agent: {session: {header: {id: sessionId}}},
  } as unknown as AssembleContext;
}

test("a run's prompt says where the model works, how its run ends and where the box's README is, its working directory, and leaves out dsh's sections about the host, and dsh's runtime contexts", async () => {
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
    ['box:where', 'box:run', 'tool:bash', 'tool:write'],
  );
  const where =
    sections.find(section => section.name === 'box:where')?.text ?? '';
  assert.equal(where, boxPrompt.WHERE);
  assert.match(
    where,
    /^You work in a container of your own, as root, with network access, which has Node\.js and bash: /u,
  );
  assert.match(where, /your last message is the text your caller gets/u);
  assert.match(
    where,
    /\/fleet\/README\.md says what your container runs and has beside, what services it has, their commands, and how your programs use them\.$/u,
  );
  assert.equal(
    sections.find(section => section.name === 'box:run')?.text,
    'Your working directory is /run/work.',
  );
  assert.equal(
    sections.find(section => section.name === 'tool:write')?.text,
    boxPrompt.READ_FIRST,
  );
});

test("a run's prompt lists its files, each with what to do with it, its kind, its place and what it is, after the section its config names", async () => {
  const ctx = await prompted(
    {
      files: {
        list: {
          mode: 'in',
          kind: 'file',
          base: 'list.txt',
          description: 'The list, {{one}} a line.',
          place: '/run/in/list.txt',
        },
        site: {
          mode: 'replace',
          kind: 'dir',
          base: 'site',
          description: 'The pages.',
          place: '/run/work/site',
        },
        extra: {mode: 'out', base: 'extra', place: '/run/out/extra'},
      },
    },
    {after: 'harness:where'},
  );
  ctx.systemPrompt.section({
    name: 'harness:where',
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 2,
    text: 'What the harness says.',
  });
  const {sections} = await ctx.systemPrompt.assemble(forSession(SESSION));
  const names = sections.map(section => section.name);
  assert.equal(names.indexOf('box:run'), names.indexOf('harness:where') + 1);
  assert.equal(
    sections.find(section => section.name === 'box:run')?.text,
    [
      'Your working directory is /run/work.',
      '',
      'Your files:',
      '',
      '- `list`, a file to read, at /run/in/list.txt: The list, {{one}} a line.',
      '- `site`, a directory to change, at /run/work/site: The pages.',
      '- `extra`, a file or directory to leave at /run/out/extra',
      '',
      'The run fails unless each out and replace path holds what its line says when you stop. ' +
        "A directory you leave replaces your caller's whole: what you remove from it is removed there too.",
    ].join('\n'),
  );
  // Only the rules of the modes the run has.
  assert.equal(
    boxPrompt.runText({
      cwd: '/run/work',
      files: {
        list: {
          mode: 'in',
          kind: 'file',
          base: 'list.txt',
          place: '/run/in/list.txt',
        },
      },
    }),
    'Your working directory is /run/work.\n\nYour files:\n\n- `list`, a file to read, at /run/in/list.txt',
  );
  // What is mounted is the caller's own, changed as the agent changes it.
  assert.equal(
    boxPrompt.runText({
      cwd: '/run/work',
      files: {
        site: {
          mode: 'replace',
          kind: 'dir',
          base: 'site',
          ref: 'vol:site',
          place: '/run/work/site',
        },
      },
    }),
    [
      'Your working directory is /run/work.',
      '',
      'Your files:',
      '',
      '- `site`, a directory to change, at /run/work/site',
      '',
      'What you change in /run/work/site is changed for your caller as you change it, and stays so if you fail: it is ' +
        'mounted there, so change what it holds, and do not remove or rename the directory itself.',
    ].join('\n'),
  );
  // A run without files has its working directory alone.
  assert.equal(
    boxPrompt.runText({cwd: '/run/work', files: {}}),
    'Your working directory is /run/work.',
  );
});

test("the preset hides the host's tools, such as another bundle's, from each of its agents, and from no other, as each is registered", async () => {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolRuntime, {});
  // As dsh's base bundle has it.
  ctx.tools.setRoot(new NativeToolRegistry());
  ctx.provide('tauRuns', {
    runOf: (sessionId: string) => sessionId,
    entry: async () => ({cwd: '/run/work', files: {}}),
  } as unknown as Context['tauRuns']);
  const tool = (name: string): Parameters<typeof ctx.tools.register>[0] =>
    defineTool({
      name,
      description: 'A tool.',
      parameters: {},
      output: {schema: {type: 'null'}, render: () => []},
      execute: async () => null,
    });
  ctx.tools.register(tool('web_fetch'));
  const preset = {preset: 'box'};
  const presetCtx = createScope(ctx, preset).ctx;
  await presetCtx.plugin(boxPrompt, {});
  // The preset's own, and one registered after the preset is mounted, as dsh
  // may mount it first.
  await presetCtx.plugin({
    inject: ['tools'],
    apply: (inner: Context) => {
      inner.tools.register(tool('bash'));
      inner.tools.register(tool('read'));
    },
  });
  // One of the host's by a name the preset has a tool of its own by too.
  const hostRead = tool('read');
  ctx.tools.register(hostRead);
  ctx.tools.register(tool('host_tool'));
  const agent = {agent: "a run's"};
  bindScopeParent(agent, preset);
  assert.deepEqual(
    ctx.tools
      .getAll(agent)
      .map(({name}) => name)
      .sort(),
    ['bash', 'read'],
  );
  assert.notEqual(ctx.tools.get('read', agent), hostRead);
  assert.deepEqual(
    ctx.tools
      .getAll({agent: 'another'})
      .map(({name}) => name)
      .sort(),
    ['host_tool', 'read', 'web_fetch'],
  );
});

test("the preset hides the host's skills from each of its agents, and from no other, and its own skills win", async () => {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  ctx.provide('tauRuns', {
    runOf: (sessionId: string) => sessionId,
    entry: async () => ({cwd: '/run/work', files: {}}),
  } as unknown as Context['tauRuns']);
  const skill = (name: string, content: string) => ({
    name,
    description: `The ${name} skill.`,
    source: 'bundled',
    content,
  });
  ctx.skills.register(skill('office', "The host's office."));
  ctx.skills.register(skill('greet', "The host's greet."));
  const preset = {preset: 'box'};
  const presetCtx = createScope(ctx, preset).ctx;
  await presetCtx.plugin(boxPrompt, {});
  await presetCtx.plugin({
    inject: ['skills'],
    apply: (inner: Context) => {
      inner.skills.register(skill('greet', "The preset's greet."));
    },
  });
  const agent = {agent: "a run's"};
  bindScopeParent(agent, preset);
  const invocable = async (scope: object): Promise<string[]> =>
    (await ctx.skills.list({scope}))
      .filter(isModelInvocable)
      .map(({name}) => name)
      .sort();
  assert.deepEqual(await invocable(agent), ['greet']);
  assert.equal(
    (await ctx.skills.get('greet', {scope: agent}))?.content,
    "The preset's greet.",
  );
  assert.deepEqual(await invocable({agent: 'another'}), ['greet', 'office']);
});

test("a member of a run, a session its session started, is told where it works, as a subagent in the run's box, and its working directory", () => {
  const assembly = {
    sections: [
      {name: boxPrompt.WHERE_SECTION, order: 1, text: boxPrompt.WHERE},
      {name: 'tool:bash', order: 2, text: 'Check the exit code.'},
    ],
    contexts: [],
    variables: {},
  };
  const entry = {
    cwd: '/run/work',
    files: {
      report: {mode: 'out', kind: 'file', place: '/run/out/report.md'},
    },
  } as unknown as Run;
  const {sections} = boxPrompt.boxed(
    assembly,
    entry,
    boxPrompt.WHERE_SECTION,
    true,
  );
  assert.deepEqual(
    sections
      .sort((a, b) => a.order - b.order)
      .map(({name, text}) => [name, text]),
    [
      [boxPrompt.WHERE_SECTION, boxPrompt.MEMBER_WHERE],
      [boxPrompt.RUN_SECTION, 'Your working directory is /run/work.'],
      ['tool:bash', 'Check the exit code.'],
    ],
  );
});
