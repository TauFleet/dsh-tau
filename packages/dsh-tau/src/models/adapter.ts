/**
 * The route `fleet`: dsh's LLM adapter over the models of fleet's gateway
 * (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/models.md),
 * which the gateway calls for its user with pi-ai, keeping the credentials, so
 * that dsh holds none. Its models are those the gateway's `Models.List` gives
 * the user dsh reaches it as, by the gateway's ids, `<provider>/<model>`, each
 * described to dsh from pi-ai's description of it. A call is dsh's request as
 * pi-ai's conversation (./context.ts), made with pi-ai's own pi-messages
 * client at the gateway's endpoint, saying dsh's attribution, and, for a run's
 * session, the run it is for, as the gateway's `tau` names it; its events come
 * back as dsh's chunks (./stream.ts), with what a later request needs of the
 * response (./replay.ts), and how it failed, if it did, by what the route saw
 * of its exchange with the gateway (./exchange.ts). The gateway tries a
 * call's provider again itself; dsh tries again, as the route's retry policy
 * says, only what the gateway could not: a call whose connection to the
 * gateway failed, or fell silent, and one the gateway says its caller may.
 * @module @sleepymug/dsh-tau/models/adapter
 */

import type {AttachmentStore} from '@deepseek-ai/dsh-attachment';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  attributionHeaders,
  EMPTY_RESPONSE_CODE,
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
  resolveRetryPolicy,
} from '@deepseek-ai/dsh-llm';
import type {
  BuiltinLlmFailureCode,
  GenerateOptions,
  ImageAttachmentAccess,
  ImageBlock,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  ModelModality,
  PreparedAdapterCall,
  ResolvedRetryPolicy,
  StreamChunk,
  ToolSchema,
} from '@deepseek-ai/dsh-llm';
import type {
  Context as PiContext,
  Model,
  ModelInputModality,
  SimpleStreamOptions,
  ThinkingLevel,
} from '@earendil-works/pi-ai';
import {streamSimple} from '@earendil-works/pi-ai/api/pi-messages';
import {getSupportedThinkingLevels} from '@earendil-works/pi-ai/models';
import {normalizeContext} from '@earendil-works/pi-ai/utils/transcript';
import type {ModelInfo, ModelsEndpoint} from '@sleepymug/fleet';
import {HEADERS, MODELS_HEARTBEAT_MS} from '@sleepymug/fleet-protocol/wire';
import type {Harness} from '../harness.ts';
import {changesTools, contextOf, type Images} from './context.ts';
import {Exchange} from './exchange.ts';
import {type Answering, chunksOf} from './stream.ts';

/** The route's name, the provider dsh's requests name. */
export const ROUTE = 'fleet';

/**
 * How long the route hears nothing of the gateway before it gives a call up:
 * four of the gateway's heartbeats, which it says while a call's stream is
 * open, and for an answer to `Models.List`.
 */
export const IDLE_MS: number = 4 * MODELS_HEARTBEAT_MS;

/**
 * How dsh tries a call of the route again: as its own default policy does,
 * five times at most, but only what the gateway could not, so that their
 * tries never multiply: a call whose connection to the gateway failed,
 * `TRANSPORT`, or fell silent, `TIMEOUT`; one the gateway says may be tried
 * again, some of whose response had come, `STREAM_CLOSED`, or `TIMEOUT`; and
 * one that answered nothing, `EMPTY_RESPONSE`, a failure only dsh calls one.
 * A provider's failure the gateway gave up on, `SERVER` or `RATE_LIMIT`, is
 * not; dsh offers each to be continued by hand.
 */
export const RETRY_POLICY: ResolvedRetryPolicy = resolveRetryPolicy(
  {
    mode: 'normal',
    retryableCodes: [
      'TRANSPORT',
      'TIMEOUT',
      'STREAM_CLOSED',
      EMPTY_RESPONSE_CODE,
    ] satisfies BuiltinLlmFailureCode[],
  },
  `the route ${ROUTE}'s retry policy`,
);

/** What the route uses of the gateway's models: the fleet SDK's. */
export interface ModelsPort {
  /** The models the caller can use now; `signal` gives the call up. */
  list(options?: {signal?: AbortSignal}): Promise<ModelInfo[]>;
  /** Where pi-ai's pi-messages client calls them. */
  readonly endpoint: ModelsEndpoint;
}

/** What the route is given. */
export interface FleetAdapterParts {
  readonly models: ModelsPort;
  /**
   * The run a session is of, as the gateway's `tau` names it,
   * `<service>/<id>`; none for a session that is no run's.
   */
  runOf(session: string): string | undefined;
  /**
   * dsh's attachment store, which gives a request's images, if dsh has one,
   * and where a session's tools read an image, if they can.
   */
  images(session: string | undefined):
    | {
        store: AttachmentStore;
        access(
          ref: ImageBlock['attachment'],
        ): ImageAttachmentAccess | undefined;
      }
    | undefined;
  /** Told what goes wrong outside a call. */
  log(message: string): void;
  /**
   * How long the route hears nothing of the gateway before it gives a call
   * up; {@link IDLE_MS} without it, which a test shortens.
   */
  readonly idleMs?: number;
}

/**
 * The run a session is, or is a member of, as `runs` know it: of its
 * harness's service, by the run's id, while the harness is served.
 */
export function runOfSession(runs: {
  runOf(session: string): string | undefined;
  harnessOf(
    session: string,
  ): {readonly service: Pick<Harness['service'], 'name'>} | undefined;
}): (session: string) => string | undefined {
  return session => {
    const run = runs.runOf(session);
    const harness = runs.harnessOf(session);
    return run === undefined || harness === undefined
      ? undefined
      : `${harness.service.name}/${run}`;
  };
}

/** The model a call is of, as the gateway describes it. */
interface Described {
  /** The route's id of it, the gateway's, `<provider>/<model>`. */
  readonly id: string;
  /** pi-ai's description of it, as the gateway gives it. */
  readonly model: Model<string>;
}

/** The route `fleet`, an adapter of dsh's LLM layer. */
export class FleetAdapter extends LlmAdapter {
  /** The models the gateway gave last, by the route's id. */
  private known = new Map<string, Described>();

  constructor(private readonly parts: FleetAdapterParts) {
    super();
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return {id: provider, name: "fleet's gateway"};
  }

  /** The route's retry policy, {@link RETRY_POLICY}. */
  override providerRetryPolicy(): ResolvedRetryPolicy {
    return RETRY_POLICY;
  }

  /** The models the gateway's user can use now, chat models alone. */
  override async listModels(
    provider: string,
  ): Promise<readonly LlmModelInfo[]> {
    const models = await this.refresh();
    return models.map(({id, model}) => ({
      provider,
      id,
      name: model.name,
      inputModalities: modalitiesOf(model),
    }));
  }

  override async resolveModel(
    provider: string,
    model: string,
  ): Promise<LlmResolvedModelInfo> {
    return infoOf(provider, await this.describe(model));
  }

  override async prepareCall(
    provider: string,
    model: string,
  ): Promise<PreparedAdapterCall> {
    const described = await this.describe(model);
    return {
      model: infoOf(provider, described),
      stream: options => this.call(options, described),
    };
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    yield* this.call(options, await this.describe(options.model));
  }

  /**
   * The models the gateway gives now, kept for the calls that follow.
   * @throws LlmError by why the gateway gave none: `TRANSPORT`, it could not
   *     be reached; `TIMEOUT`, it said nothing for the idle time; `AUTH`, it
   *     refused dsh's user; else `UNKNOWN`.
   */
  private async refresh(): Promise<Described[]> {
    const idleMs = this.parts.idleMs ?? IDLE_MS;
    const deadline = AbortSignal.timeout(idleMs);
    let listed: ModelInfo[];
    try {
      listed = await this.parts.models.list({signal: deadline});
    } catch (error) {
      throw listFailure(error, deadline.aborted, idleMs);
    }
    const described = listed
      .map(({id, description}) => ({
        id,
        model: description as unknown as Model<string>,
      }))
      .filter(({model}) => model.type === undefined || model.type === 'chat');
    this.known = new Map(described.map(found => [found.id, found]));
    return described;
  }

  /**
   * A model the gateway gives, as it gave it last, or now, if it did not.
   * @throws LlmError `UNKNOWN_MODEL` for one the gateway's user cannot use.
   */
  private async describe(id: string): Promise<Described> {
    let described = this.known.get(id);
    if (described === undefined) {
      const models = await this.refresh();
      described = models.find(found => found.id === id);
    }
    if (described === undefined) {
      throw new LlmError(
        `the route fleet: the gateway gives no model ${id}; \`fleet models\` lists those its user can use, and \`fleet models login <provider>\` signs in to a provider`,
        'UNKNOWN_MODEL',
      );
    }
    return described;
  }

  /** A call of a model, as dsh's chunks. */
  private async *call(
    options: GenerateOptions,
    described: Described,
  ): AsyncGenerator<StreamChunk> {
    if (options.stop !== undefined) {
      throw new LlmError(
        'the route fleet takes no stop sequences',
        'UNSUPPORTED_OPTION',
      );
    }
    const {id, model} = described;
    const reasoning = levelOf(model, options.reasoningEffort);
    const session =
      options.sessionId === undefined ? undefined : String(options.sessionId);
    const context = await this.contextFor(options, described, session);
    const run = session === undefined ? undefined : this.parts.runOf(session);
    const {baseUrl, apiKey, fetch} = this.parts.models.endpoint;
    // Stopping early, as a consumer gone, gives the call up, as does the
    // gateway falling silent.
    const given = new AbortController();
    const signal =
      options.signal === undefined
        ? given.signal
        : AbortSignal.any([options.signal, given.signal]);
    const exchange = new Exchange(
      this.parts.idleMs ?? IDLE_MS,
      options.signal,
      signal,
      () => {
        given.abort(new Error('the route fleet: the gateway fell silent'));
      },
    );
    try {
      const events = streamSimple(
        routedModel(described, baseUrl),
        normalizeContext(context),
        {
          ...askedOf(options, reasoning, session, run),
          apiKey,
          fetch: exchange.fetchOver(fetch),
          onProviderStreamEvent: event => {
            exchange.heard(event);
          },
          signal,
        },
      );
      const answering: Answering = {
        model: id,
        answered: {api: model.api, provider: model.provider, id: model.id},
        contextWindow: model.contextWindow,
      };
      yield* chunksOf(events, answering, () => exchange.seen());
    } finally {
      exchange.stop();
      given.abort(new Error('the route fleet: the response is not read on'));
    }
  }

  /** A request's conversation, its images as dsh gives `session` them. */
  private contextFor(
    options: GenerateOptions,
    {id, model}: Described,
    session: string | undefined,
  ): Promise<PiContext> {
    const dshImages = this.parts.images(session);
    let images: Images | undefined;
    if (dshImages !== undefined) {
      images = {
        store: dshImages.store,
        access: ref => dshImages.access(ref),
        target: ref => this.imageRequestTarget(ROUTE, id, ref),
      };
    }
    return contextOf(withPlaceholder(options, model), images, why => {
      this.parts.log(
        `an earlier message of ${id} is sent as another model's: ${why}`,
      );
    });
  }
}

/** A model as pi-ai's pi-messages client calls it, at the gateway's. */
function routedModel(
  {id, model}: Described,
  baseUrl: string,
): Model<'pi-messages'> {
  return {
    id,
    name: model.name,
    api: 'pi-messages',
    provider: ROUTE,
    baseUrl,
    reasoning: model.reasoning,
    input: model.input,
    cost: model.cost,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  };
}

/**
 * What a call asks of the model, as pi-ai's options have it, and whom it is
 * for: dsh's attribution, the session, and the run, if it is a run's.
 */
function askedOf(
  {temperature, maxTokens}: GenerateOptions,
  reasoning: ThinkingLevel | undefined,
  session: string | undefined,
  run: string | undefined,
): SimpleStreamOptions {
  const headers: Record<string, string> = {...attributionHeaders()};
  if (run !== undefined) headers[HEADERS.run] = run;
  const asked: SimpleStreamOptions = {headers};
  if (reasoning !== undefined) asked.reasoning = reasoning;
  if (temperature !== undefined) asked.temperature = temperature;
  if (maxTokens !== undefined) asked.maxTokens = maxTokens;
  if (session !== undefined) asked.sessionId = session;
  return asked;
}

/**
 * Why the gateway gave no models, as dsh routes it: by its Connect code,
 * `unavailable`, it could not be reached, `TRANSPORT`, or `unauthenticated`
 * or `permission_denied`, `AUTH`; `TIMEOUT`, once it said nothing for the
 * idle time, `timedOut`; else `UNKNOWN`.
 */
function listFailure(
  error: unknown,
  timedOut: boolean,
  idleMs: number,
): LlmError {
  if (timedOut) {
    return new LlmError(
      `the route fleet: the gateway gave no models in ${String(idleMs)} ms`,
      'TIMEOUT',
      {cause: error},
    );
  }
  const said = ConnectError.from(error);
  return new LlmError(
    `the route fleet: the gateway gave no models: ${said.message}`,
    codeOfListFailure(said.code),
    {cause: error},
  );
}

/** The code dsh routes a failure to list the models by, of its Connect code. */
function codeOfListFailure(code: Code): BuiltinLlmFailureCode {
  switch (code) {
    case Code.Unavailable:
      return 'TRANSPORT';
    case Code.Unauthenticated:
    case Code.PermissionDenied:
      return 'AUTH';
    default:
      return 'UNKNOWN';
  }
}

/**
 * A model as dsh resolves it: its name, what it takes in, its context window
 * and its output, its reasoning efforts, pi-ai's thinking levels it has, and
 * the updates it takes mid-conversation ({@link updatesOf}).
 */
function infoOf(
  provider: string,
  {id, model}: Described,
): LlmResolvedModelInfo {
  const levels = model.reasoning ? getSupportedThinkingLevels(model) : [];
  const info: LlmResolvedModelInfo = {
    provider,
    id,
    name: model.name,
    inputModalities: modalitiesOf(model),
    context: {contextWindow: model.contextWindow},
  };
  if (Number.isSafeInteger(model.maxTokens) && model.maxTokens > 0) {
    info.defaultMaxTokens = model.maxTokens;
  }
  if (levels.length > 0) {
    const efforts = levels.map(level => ({
      id: ReasoningEffortId(level),
      name: `${level.charAt(0).toUpperCase()}${level.slice(1)}`,
    }));
    info.reasoning = {efforts};
  }
  return {...info, ...updatesOf(model)};
}

/**
 * What a model takes mid-conversation, as its compatibility settings in
 * pi-ai's description say: a system prompt changed later in the history, if it
 * takes system messages there; and tools added there, and removed, as its API
 * has them, Anthropic's messages both, OpenAI's completions and responses
 * those added. Without, dsh gives each request the prompt first and its whole
 * tool list.
 */
export function updatesOf(
  model: Model<string>,
): Pick<LlmResolvedModelInfo, 'systemPromptUpdate' | 'toolUpdate'> {
  const compat = (model.compat ?? {}) as Readonly<Record<string, unknown>>;
  if (compat['supportsMidConvoSystemMessages'] !== true) return {};
  switch (model.api) {
    case 'anthropic-messages':
      return compat['supportsMidConvoToolChanges'] === true
        ? {systemPromptUpdate: 'in-history', toolUpdate: 'in-history'}
        : {systemPromptUpdate: 'in-history'};
    case 'openai-completions':
      return compat['supportsMidConvoToolAdditions'] === true
        ? {systemPromptUpdate: 'in-history', toolUpdate: 'addition-only'}
        : {systemPromptUpdate: 'in-history'};
    case 'openai-responses':
    case 'azure-openai-responses':
    case 'openai-codex-responses':
      return compat['supportsAdditionalTools'] === true ||
        compat['supportsToolSearch'] === true
        ? {systemPromptUpdate: 'in-history', toolUpdate: 'addition-only'}
        : {systemPromptUpdate: 'in-history'};
    default:
      return {systemPromptUpdate: 'in-history'};
  }
}

/**
 * A tool active from the start, which a request to Anthropic's messages whose
 * tools are all loaded later gets, since Anthropic takes no tool list without
 * one; the model is told never to call it.
 */
const PLACEHOLDER: ToolSchema = {
  name: 'DeferredToolPlaceholder',
  description:
    'Reserved placeholder that keeps deferred tool loading active; never call this tool.',
  parameters: {type: 'object', properties: {}},
};

/**
 * The request as the model takes it: one to Anthropic's messages that changes
 * tools mid-conversation, all its tools loaded later, with {@link PLACEHOLDER}
 * first.
 */
function withPlaceholder(
  options: GenerateOptions,
  model: Model<string>,
): GenerateOptions {
  const takesChanges =
    model.api === 'anthropic-messages' &&
    updatesOf(model).toolUpdate === 'in-history';
  if (!takesChanges) return options;
  const hasChanges = options.messages.some(
    message => message.role === 'developer' && changesTools(message),
  );
  const tools = options.tools ?? [];
  const allLater = tools.every(tool => tool.deferLoading === true);
  if (!hasChanges || !allLater) return options;
  return {...options, tools: [PLACEHOLDER, ...tools]};
}

/** What a model takes in, as dsh names it. */
function modalitiesOf(model: Model<string>): ModelModality[] {
  return model.input.filter(
    (input: ModelInputModality): input is ModelModality =>
      input === 'text' || input === 'image',
  );
}

/**
 * The thinking level an effort asks of a model, pi-ai's; none for none, or
 * for `off`, which is the model's thinking left out.
 * @throws LlmError `UNSUPPORTED_REASONING_EFFORT` for one the model has not.
 */
function levelOf(
  model: Model<string>,
  effort: string | undefined,
): ThinkingLevel | undefined {
  if (effort === undefined) return undefined;
  const levels: readonly string[] = model.reasoning
    ? getSupportedThinkingLevels(model)
    : [];
  if (!levels.includes(effort)) {
    throw new LlmError(
      `the route fleet: the model ${model.provider}/${model.id} has no reasoning effort ${effort}`,
      'UNSUPPORTED_REASONING_EFFORT',
    );
  }
  return effort === 'off' ? undefined : (effort as ThinkingLevel);
}
