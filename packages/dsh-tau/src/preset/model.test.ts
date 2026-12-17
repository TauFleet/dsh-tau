import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import {ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import * as startModelPlugin from './model.ts';
import {choiceFor, type ModelChoice} from './model.ts';
import type {StartModel} from '../harness.ts';

/** dsh's default, as dsh's agent gives it before any model is chosen. */
const DEFAULT: ModelChoice = {
  provider: 'openai-codex',
  model: 'gpt-6-astra',
  reasoningEffort: ReasoningEffortId('low'),
};

test("a route is the model a session starts on, with its effort, or none, the route's own; an effort alone applies to dsh's default; nothing leaves dsh's default", () => {
  assert.deepEqual(
    choiceFor(DEFAULT, {
      route: {provider: 'mock', model: 'mock-model'},
      reasoningEffort: 'high',
    }),
    {provider: 'mock', model: 'mock-model', reasoningEffort: 'high'},
  );
  assert.deepEqual(
    choiceFor(DEFAULT, {route: {provider: 'mock', model: 'mock-model'}}),
    {provider: 'mock', model: 'mock-model'},
  );
  assert.deepEqual(choiceFor(DEFAULT, {reasoningEffort: 'high'}), {
    ...DEFAULT,
    reasoningEffort: 'high',
  });
  assert.equal(choiceFor(DEFAULT, {}), undefined);
});

/**
 * A session's agent: the header of its last request, none before the first,
 * the model picked in its chat box, if any, and each model chosen for it.
 */
function agentOf(session: {header?: ModelChoice; picked?: ModelChoice} = {}): {
  agent: Agent;
  chosen: ModelChoice[];
} {
  const chosen: ModelChoice[] = [];
  const agent = {
    session: {
      header: {id: 'session-run'},
      requestHeader: () =>
        session.header === undefined ? undefined : {config: session.header},
      picked: session.picked,
    },
    model: {
      current: () => session.picked ?? session.header ?? DEFAULT,
      select: (choice: ModelChoice) => {
        chosen.push(choice);
      },
    },
  } as unknown as Agent;
  return {agent, chosen};
}

/**
 * A context with the plugin, whose sessions' harness starts each on `model`.
 */
async function withModel(model: StartModel): Promise<Context> {
  const ctx = new Context();
  ctx.provide('sessionProjections', {
    register: async () => ({
      stateOf: (session: {picked?: ModelChoice}) => ({
        pending: session.picked ?? null,
      }),
    }),
  });
  ctx.provide('arunRuns', {
    harnessOf: () => ({startModel: () => model}),
  } as unknown as Context['arunRuns']);
  await ctx.plugin(startModelPlugin);
  return ctx;
}

/** Create an agent, as dsh does, before its first step. */
async function create(ctx: Context, agent: Agent): Promise<void> {
  await ctx.serial('agent/created', {agent, source: 'new'} as never);
}

const RUN_MODEL: StartModel = {
  route: {provider: 'mock', model: 'mock-model'},
  reasoningEffort: 'high',
};

test("a run's session's agent is given the model its harness names as dsh creates it, before its first request", async () => {
  const ctx = await withModel(RUN_MODEL);
  const {agent, chosen} = agentOf();
  await create(ctx, agent);
  assert.deepEqual(chosen, [
    {provider: 'mock', model: 'mock-model', reasoningEffort: 'high'},
  ]);
});

test('an agent made again after its first request, as on resuming, keeps the model dsh gives it, its last request’s or one picked in its chat box', async () => {
  const ctx = await withModel(RUN_MODEL);
  const started = {provider: 'mock', model: 'other-model'};
  const resumed = agentOf({header: started});
  await create(ctx, resumed.agent);
  assert.equal(resumed.agent.model.current(), started);
  assert.deepEqual(resumed.chosen, []);
});

test("a model picked before the first request is the session's", async () => {
  const ctx = await withModel(RUN_MODEL);
  const picked = {provider: 'codex', model: 'gpt-6-astra'};
  const {agent, chosen} = agentOf({picked});
  await create(ctx, agent);
  assert.equal(agent.model.current(), picked);
  assert.deepEqual(chosen, []);
});
