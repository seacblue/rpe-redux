/**
 * Owns the value API anyone outside the app sees.
 *
 * The registry itself is `core/state/values.ts`. The host facade can read or
 * write any value by id; an Extension receives the capability-gated view from
 * `core/extensions/capabilityGate.ts`, which may write only values the same
 * package declared (its settings and its own `define` entries). Use a handle for
 * every value; dynamic lookup remains an internal registry concern. The sandbox
 * exposes the same handles through an asynchronous bridge; definition callbacks
 * stay on the host because the registry invokes them synchronously.
 *
 * Minimal usage:
 * ```js
 * const enabled = redux.values.define({ id: "plugin.enabled", initial: false });
 * enabled.subscribe(() => console.log(enabled.get()));
 * enabled.set(true);
 * const playbackRate = redux.values.getHandle<string>("editor.rate");
 * playbackRate.subscribe(() => console.log(playbackRate.get()));
 * redux.values.getHandle("plugin.enabled").set(true);
 * ```
 */
import { values as valueRegistry } from "../state/values.ts";
import type { ValueHandle } from "../state/values.ts";

/**
 * The package-facing definition of a named value.
 *
 * Only the id and the initial value cross the public contract. The host keeps
 * persistence choices (`persist`, `storageKey`, `legacyStorageKey`) and the
 * validation callbacks internal, so a package cannot select a preference
 * section or adopt a host preference key.
 */
export interface PublicValueDefinition<T> {
  id: string;
  initial: T;
}

/** Named values exposed to plugins through stable handles. */
export const values = Object.freeze({
  /** Declare a new named value; throws on a duplicate id. */
  define: <T>(definition: PublicValueDefinition<T>): ValueHandle<T> =>
    valueRegistry.define(definition),
  /** Read the handle for a declared value; throws when unknown. */
  getHandle: <T>(id: string): ValueHandle<T> => valueRegistry.getHandle<T>(id),
});

export type { ValueHandle } from "../state/values.ts";
