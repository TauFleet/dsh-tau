# dsh-tau/models

The route `fleet`: dsh's LLM adapter over the models of fleet's gateway
(https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/models.md),
which the gateway calls for its users with pi-ai, keeping the credentials, so
that dsh holds none. Any session may be on one of its models, as picked in its
chat box or as dsh's default model, a run's and a person's alike; a call for a
run's session names its run, which the gateway keeps with the call's usage.

## Provides

`tau-models` (`@sleepymug/dsh-tau/models/plugin`), a dsh plugin that
dsh-tau's `cordis.patch.yml` mounts, which registers the route `fleet` with
dsh's LLM layer, `ctx.llm`, an adapter on dsh's documented seam, `LlmAdapter`
(`models/adapter.ts`). It builds on `ctx.fleet`, the gateway's client, whose
user's models it offers, and `ctx.tauRuns` (docs/dsh-tau/runs.md). It has no
config.

A model of the route is named as the gateway names it, `<provider>/<model>`,
such as `anthropic/claude-sonnet-4-5`, the route being `fleet`:

```yaml
- id: agent-default-model
  config: { provider: fleet, model: anthropic/claude-sonnet-4-5 }
```

## Design

- **Its models** are those the gateway's `Models.List` gives dsh's user now,
  the models of each provider it has a credential for, its own or the public
  one, its chat models alone: dsh's model picker lists them under the route,
  each by its name, and a model a person signs in to a provider for, with
  `fleet models login <provider>`
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet/cli/index.md), is
  there the next time dsh asks. Each is described to dsh from pi-ai's
  description of it, as the gateway gives it: its name; what it takes in,
  text, and images if it takes them; its context window; its output, as the
  `maxTokens` a request without one says, as pi-ai's own default is; and its
  reasoning efforts, pi-ai's thinking levels the model has, `off` among them,
  which leaves its thinking out; and what it takes mid-conversation, as its
  compatibility settings, `compat`, say, as dsh's own pi-ai route has it: a
  system prompt changed later in the history, a model that takes system
  messages there, `supportsMidConvoSystemMessages`; and tools added and
  removed there, Anthropic's messages with `supportsMidConvoToolChanges`, or
  added alone, OpenAI's completions with `supportsMidConvoToolAdditions`, and
  its responses with `supportsAdditionalTools` or `supportsToolSearch`. dsh
  then sends a changed prompt, and a tool loaded later, after the history it
  has sent, which a provider's cache keeps, in place of the prompt first and
  the whole tool list each request. A request to Anthropic's messages that
  changes tools, all of them loaded later, gets a tool active from the start,
  which the model is told never to call, since Anthropic takes no tool list
  without one. dsh takes no cost of a model. The route
  keeps the list the gateway gave last, so that resolving a model the list has
  asks the gateway nothing, and asks again for one it has not.
- **A call** (`models/context.ts`) is dsh's request as pi-ai's conversation, its
  `Context`: the leading system messages, a section a block, parted by a blank
  line, and a one-shot call's `system`, its system prompt; a later system
  message, and a developer message's text and the tools it adds and removes,
  pi-ai's system message in place; each user's and tool's message, pi-ai's, a
  tool's result named by its call's tool; each assistant's, as its replay state
  has it (below); and the tools declared now, but those dsh loads later. It is
  made with pi-ai's own pi-messages client, `streamSimple` of
  `@earendil-works/pi-ai/api/pi-messages`,
  the model a pi-ai `Model` of the API `pi-messages` at the gateway's endpoint,
  the fleet SDK's `fleet.models.endpoint`, its `baseUrl`, the client's token
  as its key, and its `fetch`, which reaches the gateway at its address. Its
  options are the request's maximum tokens, temperature and session, and its
  effort as pi-ai's thinking level; a request with stop sequences, which
  pi-ai's calls take none of, fails, `UNSUPPORTED_OPTION`. Its headers say
  dsh's attribution, `attributionHeaders()`, and, for a run's session, or a
  member's of a run, the run it is for, `fleet-run`, as the gateway's `tau`
  names runs, `<service>/<run>`, by the service of the run's harness, while the
  harness is served; a session that is no run's says none.
- **Images** (`models/context.ts`) are dsh's attachment store's, `ctx.attachments`,
  if dsh has one: each image a user's or a tool's message sends goes as the
  store gives it for the request, after the text dsh names it with, which says
  where the session's tools read it, for a session that is no run's; a run's
  session's tools are in its box, where no host file is
  (docs/dsh-tau/world.md). An image dsh offloaded goes as dsh's text for it,
  and dsh makes a request to a model that takes no images without them.
- **A response** (`models/stream.ts`) comes back as pi-ai's events, which are
  dsh's chunks: each block's start, its deltas and its end, a tool call's
  arguments as their raw JSON; then its usage, its input, its output and what
  was read from and written to a cache, the reasoning in the output; and how
  it ended: `stop`, `tool-calls`, `max-tokens`, or a failure, by its code as
  dsh routes it (below). A response that ends with nothing in it is
  `EMPTY_RESPONSE`, and one pi-ai says went past the model's context window
  `CONTEXT_WINDOW_EXCEEDED`, so that dsh retries or compacts as it does for
  any route. An aborted call gives the gateway's call up, and ends aborted; a
  response no one reads on is given up too.
- **Failures** (`models/stream.ts`, `models/exchange.ts`) are read from what
  the route saw of its exchange with the gateway, never from what a
  failure's message says. The gateway owns the connection to a model's
  provider, and tries a call again itself while none of its response has
  reached the route; it ends a call that failed with its `error` event's
  `failure`, why, and whether its caller may try again
  (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/models.md),
  which pi-ai's client passes over and the route hears with
  `onProviderStreamEvent`. The route owns its own connection to the gateway,
  which it watches at the fetch it gives pi-ai's client, over the fleet
  SDK's. How a failed response ended is the first of these that holds:

  | What the route saw | dsh's code | dsh tries again |
  |---|---|---|
  | its caller gave it up | `ABORTED`, aborted | no |
  | nothing of the gateway, not its heartbeat, for the idle time | `TIMEOUT` | yes |
  | the gateway's `failure`, saying its caller may try again, some of the response having come | `TIMEOUT`, `deadline_exceeded`; else `STREAM_CLOSED` | yes |
  | the gateway's `failure`, one it gave up on, or that trying again cannot mend, by its code | `SERVER`, `unavailable`, `deadline_exceeded` or `internal`; `RATE_LIMIT`, `resource_exhausted`, `QUOTA` with the reason `quota`; `INVALID_REQUEST`, `invalid_argument`, `CONTEXT_WINDOW_EXCEEDED` with the reason `context_overflow`; `UNKNOWN_MODEL`, `not_found`; `AUTH`, `unauthenticated` or `permission_denied`; `UNKNOWN`, `unknown` | no |
  | the gateway's refusal before the stream, by its code | `AUTH`, no user's token or a run of a service dsh's user does not serve; `MISSING_CREDENTIAL`, a provider the user has no credential for; `UNKNOWN_MODEL`, a model no provider has; `INVALID_REQUEST`, no such call; `TRANSPORT`, `unavailable`; `SERVER`, the gateway's own failure | `TRANSPORT` alone |
  | a refusal that says no code, of what stands before the gateway | `TRANSPORT`, a server's error status; else `UNKNOWN` | `TRANSPORT` alone |
  | the connection to the gateway not made, or failed mid-stream | `TRANSPORT` | yes |
  | the gateway's stream ended without its last event | `STREAM_CLOSED` | yes |
  | what the gateway sent, no pi-messages | `MALFORMED_RESPONSE` | no |

  A failure the gateway says carries the provider's HTTP status, the wait it
  asked, as `providerRetryAfterMs`, and its id of its answer, as
  `requestId`. dsh offers each of `RATE_LIMIT`, `SERVER`, `TIMEOUT`,
  `TRANSPORT`, `EMPTY_RESPONSE` and `STREAM_CLOSED` to be continued by hand.
- **Retries.** dsh tries a call of the route again, as its retry policy,
  `RETRY_POLICY`, says, only what the gateway could not, so that their tries
  never multiply: `TRANSPORT`, `TIMEOUT`, `STREAM_CLOSED` and
  `EMPTY_RESPONSE`, five times at most, as dsh's default policy waits, the
  route's own, which `providerRetryPolicy` gives, and no config changes.
- **The idle time.** The gateway says something at least every 15 seconds
  while a call's stream is open, as it waits for a lane, for its provider,
  or to try its provider again, a heartbeat if nothing else, so that the
  route gives a call up once it hears nothing of the gateway for 60 seconds,
  `IDLE_MS`, four heartbeats, from its fetch, the connection being gone.
  The models' list, `Models.List`, is given up so too, `TIMEOUT`; a list
  the gateway could not give fails `TRANSPORT`, the gateway not reached, or
  `AUTH`, dsh's user refused, else `UNKNOWN`.
- **Replay** (`models/replay.ts`). dsh keeps an assistant message's text,
  reasoning and tool calls, and, beside them, the replay state its adapter
  gave, which it gives back to the same adapter. The route's is what pi-ai
  needs of a response again: the gateway's model that answered, as the
  gateway's pi-ai names it, its API, provider and id; the response's id; and
  each block's signature, as pi-ai has it. Given back, the message is pi-ai's
  assistant message of that model, so that pi-ai, at the gateway, knows it
  for its own model's and sends its signatures back to the provider. A
  message without the route's state, as of another route's, and one whose
  state the route cannot use, or that no longer fits it, goes as another
  model's, its text and tool calls kept and its thinking left for pi-ai to
  drop, and the route says why on dsh's stderr.

## Not yet

- The route hears nothing of the attempts the gateway makes for a call but
  heartbeats; dsh's session shows none of them.
- An image goes at the size dsh's attachment store normalized it to; nothing
  bounds a request's images.

## Built on

- dsh's LLM seam, `@deepseek-ai/dsh-llm`: `LlmAdapter`, `ctx.llm.registerAdapter`,
  its chunks and failures' codes, `providerRetryPolicy` and
  `resolveRetryPolicy`, `attributionHeaders`, and its attachment
  helpers, `requestImageHandleText`, `offloadedImageText`,
  `projectOffloadedImages` and `resolveImageAttachmentAccess`; dsh's
  attachment store, `@deepseek-ai/dsh-attachment`; and `@deepseek-ai/dsh-fs`,
  for where a host session's tools read an image.
- pi-ai, `@earendil-works/pi-ai`, within its major version, `^1.10.0`, as
  fleet's gateway takes it: its
  pi-messages client, with its `fetch` and `onProviderStreamEvent`,
  `normalizeContext`, `getSupportedThinkingLevels` and `isContextOverflow`,
  and its types.
- `@sleepymug/fleet`'s `fleet.models`, `list` and `endpoint`, and
  `@sleepymug/fleet-protocol/wire`'s `HEADERS.run`, `fleet-run`,
  `MODELS_HEARTBEAT_MS` and `ModelFailure`; `@connectrpc/connect`'s
  `ConnectError`, for why the models' list failed.
- `ctx.tauRuns`'s `harnessOf` and `runOf` (docs/dsh-tau/runs.md).
