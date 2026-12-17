import assert from 'node:assert/strict';
import {test} from 'node:test';
import {StartModelConfig, startModelOf} from './start-model.ts';

test("the model has a route of a provider and its model, and an effort, each of them unset or empty to follow dsh's default", () => {
  assert.deepEqual(startModelOf('my-model', {}), {});
  assert.deepEqual(
    startModelOf('my-model', {provider: '', model: '', reasoningEffort: ''}),
    {},
  );
  assert.deepEqual(
    startModelOf('my-model', {provider: 'mock', model: 'mock-model'}),
    {route: {provider: 'mock', model: 'mock-model'}},
  );
  assert.deepEqual(
    startModelOf('my-model', {
      provider: 'mock',
      model: 'mock-model',
      reasoningEffort: 'high',
    }),
    {route: {provider: 'mock', model: 'mock-model'}, reasoningEffort: 'high'},
  );
  assert.deepEqual(startModelOf('my-model', {reasoningEffort: 'low'}), {
    reasoningEffort: 'low',
  });
});

test('a provider without its model, or a model without its provider, fails, naming the row', () => {
  assert.throws(
    () => startModelOf('my-model', {provider: 'mock'}),
    /my-model: provider and model are given together/u,
  );
  assert.throws(
    () =>
      startModelOf('my-model', {model: 'mock-model', reasoningEffort: 'high'}),
    /my-model: provider and model are given together/u,
  );
});

test("a start model row's config keeps the model's fields as references, each unset by default", () => {
  const config = StartModelConfig({provider: 'mock', model: 'mock-model'});
  assert.equal(config.provider.get(), 'mock');
  assert.equal(config.model.get(), 'mock-model');
  assert.equal(config.reasoningEffort.get(), undefined);
  assert.equal(StartModelConfig({}).provider.get(), undefined);
});
