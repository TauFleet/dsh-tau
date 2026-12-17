/**
 * A call's exchange with the gateway, as the route `fleet` (./adapter.ts) sees
 * it, apart from the response's events, which pi-ai's pi-messages client
 * reads: what became of the connection, seen at the fetch the client is
 * given, which wraps the gateway's own, the fleet SDK's; the gateway's
 * refusal, if it refused the call; and why the gateway said it failed, from
 * the event that ended it, as the wire has it, a field pi-ai's client passes
 * over, which `onProviderStreamEvent` sees. It watches the gateway is alive:
 * the gateway says something at least every heartbeat while a call's stream
 * is open (fleet-protocol's `MODELS_HEARTBEAT_MS`), so that the route gives a
 * call up once it hears nothing for its idle time, longer than several
 * heartbeats, the connection being gone.
 * @module @sleepymug/dsh-tau/models/exchange
 */

import type {ModelFailure} from '@sleepymug/fleet-protocol/wire';
import type {Exchanged} from './stream.ts';

/** A call's exchange with the gateway, from its fetch to its stream's end. */
export class Exchange {
  private stalledNow = false;
  private brokenNow = false;
  private endedNow = false;
  private refusedNow: Exchanged['refused'];
  private failureNow: ModelFailure | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  /**
   * @param caller - the call's caller's signal, if it gave one.
   * @param given - what gives the call up: aborted by the caller, or once the
   *     gateway falls silent past `idleMs`.
   * @param stall - gives the call up once it falls silent.
   */
  constructor(
    private readonly idleMs: number,
    private readonly caller: AbortSignal | undefined,
    private readonly given: AbortSignal,
    private readonly stall: () => void,
  ) {}

  /** What the route saw of it. */
  seen(): Exchanged {
    return {
      aborted: this.caller?.aborted === true,
      stalled: this.stalledNow,
      ...(this.refusedNow === undefined ? {} : {refused: this.refusedNow}),
      ...(this.failureNow === undefined ? {} : {failure: this.failureNow}),
      broken: this.brokenNow,
      ended: this.endedNow,
    };
  }

  /**
   * A fetch over `inner`, the gateway's, which watches it: a failure to
   * reach the gateway, or to read its stream, not one the call was given up
   * by, broken; an answer that is no stream, the gateway's refusal, with its
   * code, as its body says it; each piece of the stream, a heartbeat among
   * them, the gateway alive.
   */
  fetchOver(inner: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
      this.alive();
      let response: Response;
      try {
        response = await inner(input, init);
      } catch (error) {
        if (!this.given.aborted) this.brokenNow = true;
        throw error;
      }
      this.alive();
      if (!response.ok) {
        this.refusedNow = {
          status: response.status,
          ...codeIn(
            await response
              .clone()
              .text()
              .catch(() => ''),
          ),
        };
        return response;
      }
      if (response.body === null) return response;
      return new Response(this.watched(response.body), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    };
  }

  /**
   * Told each event as the gateway sent it, before pi-ai's client reads it:
   * the `error` that ends a call says why it failed.
   */
  heard(event: unknown): void {
    if (typeof event !== 'object' || event === null) return;
    const {type, failure} = event as {type?: unknown; failure?: unknown};
    if (type === 'done' || type === 'error') this.stop();
    if (type === 'error' && typeof failure === 'object' && failure !== null) {
      this.failureNow = failure as ModelFailure;
    }
  }

  /**
   * Watch no more: the gateway said its last, or its stream ended, or the
   * response is read, or given up; a caller slow to read what came is no
   * silence of the gateway's.
   */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** The gateway said something: it is watched for its idle time again. */
  private alive(): void {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.stopped || this.given.aborted) return;
      this.stalledNow = true;
      this.stall();
    }, this.idleMs);
  }

  /**
   * `body`, as it is read: each piece the gateway alive, its end ended, and a
   * failure to read it, not one the call was given up by, broken.
   */
  private watched(
    body: ReadableStream<Uint8Array>,
  ): ReadableStream<Uint8Array> {
    const reader = body.getReader();
    return new ReadableStream<Uint8Array>({
      pull: async controller => {
        let read: ReadableStreamReadResult<Uint8Array>;
        try {
          read = await reader.read();
        } catch (error) {
          if (!this.given.aborted) this.brokenNow = true;
          this.stop();
          controller.error(error);
          return;
        }
        if (read.done) {
          this.endedNow = true;
          this.stop();
          controller.close();
          return;
        }
        this.alive();
        controller.enqueue(read.value);
      },
      cancel: reason => reader.cancel(reason),
    });
  }
}

/**
 * The code of a refusal, as its body says it, `{ error: { code } }`, as the
 * gateway refuses a call; none for a body that says none.
 */
function codeIn(body: string): {code?: string} {
  try {
    const code = (JSON.parse(body) as {error?: {code?: unknown}} | null)?.error
      ?.code;
    return typeof code === 'string' && code !== '' ? {code} : {};
  } catch {
    return {};
  }
}
