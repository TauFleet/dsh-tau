/**
 * What a start model page offers, from dsh's model catalog, the one the chat
 * box's model picker offers (`remote.models.catalog()`): the models by
 * provider, and the reasoning efforts of the chosen one. A route the row's
 * config names that the catalog no longer has stays offered, as unavailable,
 * so the page shows what is saved.
 * @module @sleepymug/dsh-tau/client/start-model/catalog
 */

import type {
  ModelCatalog,
  ModelReasoningEffort,
} from '@deepseek-ai/dsh-api-settings-controller/types';

/** A provider and its model, as a start model row's config names them. */
export interface Route {
  readonly provider: string;
  readonly model: string;
}

/** A start model row's config, as dsh's settings serve it. */
export interface StartModelValue {
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** One model the page offers. */
export interface ModelChoice {
  /** The option's value, which names its route. */
  readonly key: string;
  readonly route: Route;
  /**
   * Its name, as the chat box shows it, or its route if the catalog has it no
   * longer.
   */
  readonly name: string;
}

/** One provider's models. */
export interface ProviderChoices {
  readonly provider: string;
  readonly name: string;
  readonly models: readonly ModelChoice[];
}

/** The reasoning efforts of a model, as the chat box offers them. */
export interface Efforts {
  readonly efforts: readonly ModelReasoningEffort[];
  /** The id of the model's own; none if its provider names none. */
  readonly defaultEffort?: string | undefined;
}

/** The models the page offers, and dsh's default. */
export interface Choices {
  readonly groups: readonly ProviderChoices[];
  /** The saved route, if the catalog does not have it. */
  readonly unavailable?: ModelChoice | undefined;
  /**
   * dsh's default model, which a run's session starts on without a route, and
   * its name, if the catalog has it.
   */
  readonly defaultModel?:
    {readonly route: Route; readonly name: string} | undefined;
}

/**
 * The route a config names; none for dsh's default, as for a provider without
 * its model.
 */
export function routeOf(value: StartModelValue | undefined): Route | null {
  return value?.provider && value.model
    ? {provider: value.provider, model: value.model}
    : null;
}

/** The option value of a route. */
export function routeKey(route: Route): string {
  return JSON.stringify([route.provider, route.model]);
}

/** Whether `a` and `b` are the same route, or both none. */
export function sameRoute(a: Route | null, b: Route | null): boolean {
  return a === null || b === null
    ? a === b
    : a.provider === b.provider && a.model === b.model;
}

/** What the page offers, `saved` among it whether the catalog has it or not. */
export function choicesOf(
  catalog: ModelCatalog | undefined,
  saved: Route | null,
): Choices {
  const groups = (catalog?.groups ?? [])
    .filter(group => group.models.length > 0)
    .map(group => ({
      provider: group.id,
      name: group.name,
      models: group.models.map(model => {
        const route = {provider: group.id, model: model.id};
        return {key: routeKey(route), route, name: model.name};
      }),
    }));
  return {
    groups,
    unavailable: unavailableOf(groups, saved),
    defaultModel: defaultModelOf(catalog),
  };
}

/** The saved route as a choice, if `groups` does not offer it. */
function unavailableOf(
  groups: readonly ProviderChoices[],
  saved: Route | null,
): ModelChoice | undefined {
  if (saved === null) return undefined;
  const offered = groups.some(group =>
    group.models.some(model => sameRoute(model.route, saved)),
  );
  if (offered) return undefined;
  return {key: routeKey(saved), route: saved, name: nameOf(saved)};
}

/** The catalog's default model, by its name there, or its route. */
function defaultModelOf(
  catalog: ModelCatalog | undefined,
): Choices['defaultModel'] {
  const fallback = catalog?.default;
  if (fallback === undefined) return undefined;
  return {
    route: {provider: fallback.provider, model: fallback.model},
    name: find(catalog, fallback)?.name ?? nameOf(fallback),
  };
}

/** What a route is called without the catalog. */
function nameOf(route: Route): string {
  return `${route.provider}/${route.model}`;
}

/**
 * The efforts of `route`, or, without one, of dsh's default model, which an
 * effort alone applies to; none for a model the catalog has not, or that has
 * none.
 */
export function effortsOf(
  catalog: ModelCatalog | undefined,
  route: Route | null,
): Efforts {
  const target = route ?? catalog?.default ?? null;
  const reasoning =
    target === null ? undefined : find(catalog, target)?.reasoning;
  return {
    efforts: reasoning?.efforts ?? [],
    defaultEffort: reasoning?.defaultEffort,
  };
}

function find(
  catalog: ModelCatalog | undefined,
  route: Route,
): ModelCatalog['groups'][number]['models'][number] | undefined {
  return catalog?.groups
    .find(group => group.id === route.provider)
    ?.models.find(model => model.id === route.model);
}
