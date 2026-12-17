/**
 * The route `fleet`: dsh's LLM adapter over the models of fleet's gateway
 * (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/models.md),
 * which the gateway calls for its user with pi-ai, keeping the credentials, so
 * that dsh holds none. Its models are those the gateway's `Models.List` gives
 * the user dsh reaches it as, by the gateway's ids, `<provider>/<model>`, each
 * described to dsh from pi-ai's description of it. A call is dsh's request as
 * pi-ai's conversation (./context.ts), made with pi-ai's own pi-messages
 * client at the gateway's endpoint, saying dsh's attribution, and, for a run's
 * session, the run it is for, as the gateway's `arun` names it; its events come
 * back as dsh's chunks (./stream.ts), with what a later request needs of the
 * response (./replay.ts).
 * @module @sleepymug/dsh-arun/models/adapter
 */

import type {AttachmentStore} from '@deepseek-ai/dsh-attachment';
import {
  attributionHeaders,
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
} from '@deepseek-ai/dsh-llm';
import type {
  GenerateOptions,
  ImageAttachmentAccess,
  ImageBlock,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  ModelModality,
  PreparedAdapterCall,
  StreamChunk,
  ToolSchema,
} from '@deepseek-ai/dsh-llm';
import type {
  Model,
  ModelInputModality,
  ThinkingLevel,
} from '@earendil-works/pi-ai';
import {streamSimple} from '@earendil-works/pi-ai/api/pi-messages';
import {getSupportedThinkingLevels} from '@earendil-works/pi-ai/models';
import {normalizeContext} from '@earendil-works/pi-ai/utils/transcript';
import type {ModelInfo, ModelsEndpoint} from '@sleepymug/fleet';
import {HEADERS} from '@sleepymug/fleet-protocol/wire';
import type {Harness} from '../harness.ts';
import {contextOf} from './context.ts';
import {chunksOf} from './stream.ts';

/** The route's name, the provider dsh's requests name. */
export const ROUTE = 'fleet';

/** What the route uses of the gateway's models: the fleet SDK's. */
export interface ModelsPort {
  /** The models the caller can use now. */
  list(): Promise<ModelInfo[]>;
  /** Where pi-ai's pi-messages client calls them. */
  readonly endpoint: ModelsEndpoint;
}

/** What the route is given. */
export interface FleetAdapterParts {
  readonly models: ModelsPort;
  /**
   * The run a session is of, as the gateway's `arun` names it,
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

  /** The models the gateway's user can use now, chat models alone. */
  override async listModels(
    provider: string,
  ): Promise<readonly LlmModelInfo[]> {
    return (await this.refresh()).map(({id, model}) => ({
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

  /** The models the gateway gives now, kept for the calls that follow. */
  private async refresh(): Promise<Described[]> {
    const described = (await this.parts.models.list()).flatMap(
      ({id, description}) => {
        const model = description as unknown as Model<string>;
        return model.type === undefined || model.type === 'chat'
          ? [{id, model}]
          : [];
      },
    );
    this.known = new Map(described.map(found => [found.id, found]));
    return described;
  }

  /**
   * A model the gateway gives, as it gave it last, or now, if it did not.
   * @throws LlmError `UNKNOWN_MODEL` for one the gateway's user cannot use.
   */
  private async describe(id: string): Promise<Described> {
    const described =
      this.known.get(id) ??
      (await this.refresh()).find(found => found.id === id);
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
    {id, model}: Described,
  ): AsyncGenerator<StreamChunk> {
    if (options.stop !== undefined) {
      throw new LlmError(
        'the route fleet takes no stop sequences',
        'UNSUPPORTED_OPTION',
      );
    }
    const reasoning = levelOf(model, options.reasoningEffort);
    const session =
      options.sessionId === undefined ? undefined : String(options.sessionId);
    const images = this.parts.images(session);
    const context = await contextOf(
      withPlaceholder(options, model),
      images === undefined
        ? undefined
        : {
            store: images.store,
            access: ref => images.access(ref),
            target: ref => this.imageRequestTarget(ROUTE, id, ref),
          },
      why => {
        this.parts.log(
          `an earlier message of ${id} is sent as another model's: ${why}`,
        );
      },
    );
    const run = session === undefined ? undefined : this.parts.runOf(session);
    const {baseUrl, apiKey, fetch} = this.parts.models.endpoint;
    // Stopping early, as a consumer gone, gives the call up.
    const given = new AbortController();
    const signal =
      options.signal === undefined
        ? given.signal
        : AbortSignal.any([options.signal, given.signal]);
    try {
      yield* chunksOf(
        streamSimple(
          {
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
          },
          normalizeContext(context),
          {
            apiKey,
            fetch,
            signal,
            headers: {
              ...attributionHeaders(),
              ...(run === undefined ? {} : {[HEADERS.run]: run}),
            },
            ...(reasoning === undefined ? {} : {reasoning}),
            ...(options.temperature === undefined
              ? {}
              : {temperature: options.temperature}),
            ...(options.maxTokens === undefined
              ? {}
              : {maxTokens: options.maxTokens}),
            ...(session === undefined ? {} : {sessionId: session}),
          },
        ),
        {
          model: id,
          answered: {api: model.api, provider: model.provider, id: model.id},
          contextWindow: model.contextWindow,
        },
        options.signal,
      );
    } finally {
      given.abort(new Error('the route fleet: the response is not read on'));
    }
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
  return {
    provider,
    id,
    name: model.name,
    inputModalities: modalitiesOf(model),
    context: {contextWindow: model.contextWindow},
    ...(Number.isSafeInteger(model.maxTokens) && model.maxTokens > 0
      ? {defaultMaxTokens: model.maxTokens}
      : {}),
    ...(levels.length === 0
      ? {}
      : {
          reasoning: {
            efforts: levels.map(level => ({
              id: ReasoningEffortId(level),
              name: `${level.charAt(0).toUpperCase()}${level.slice(1)}`,
            })),
          },
        }),
    ...updatesOf(model),
  };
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
  const tools = options.tools ?? [];
  const changesTools = options.messages.some(
    message =>
      message.role === 'developer' &&
      message.content.some(
        block =>
          block.type === 'tool-addition' || block.type === 'tool-removal',
      ),
  );
  return model.api === 'anthropic-messages' &&
    updatesOf(model).toolUpdate === 'in-history' &&
    changesTools &&
    tools.every(tool => tool.deferLoading === true)
    ? {...options, tools: [PLACEHOLDER, ...tools]}
    : options;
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
