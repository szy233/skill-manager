// One small store for the whole page. Views read it and subscribe; nothing else holds state.

export function createState(initial) {
  let state = { ...initial };
  const subscribers = new Set();
  return {
    get: () => state,
    /** Shallow-merge a patch and tell every subscriber once, with the new and the previous state. */
    set(patch) {
      const prev = state;
      state = { ...state, ...patch };
      for (const fn of [...subscribers]) fn(state, prev);
    },
    /** Returns a function that stops the subscription. */
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}
