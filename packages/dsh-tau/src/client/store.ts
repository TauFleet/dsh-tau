/**
 * A value a page's components follow, as React's `useSyncExternalStore` takes
 * it.
 * @module @sleepymug/dsh-arun/client/store
 */

/** A value, now and as it changes. */
export interface Store<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}
