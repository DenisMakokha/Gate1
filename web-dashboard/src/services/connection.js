// What the dashboard knows about reaching the server, learned from its own calls and from
// nothing else: there is no pill that says "Online" because nothing checked
// (docs/upgrade/08-design-system-and-ux.md, section 9: "Nothing pretends to be current").
const listeners = new Set();

// reachable: null until the server has answered or failed to; true while it answers; false when
// it could not be reached, or answered that it is being worked on.
// lastAnswerAt: when the server last answered, kept as it was during an outage, for
// "Showing the situation as of 14:02".
// maintenance: the server itself said to come back (HTTP 503), as it does during an upgrade.
const state = { reachable: null, lastAnswerAt: null, maintenance: false };

function publish(change) {
  Object.assign(state, change);
  listeners.forEach((listener) => listener({ ...state }));
}

/** The server answered a call. A refusal is an answer too: the server is there. */
export function noteAnswered(now = Date.now()) {
  if (state.reachable === true) {
    state.lastAnswerAt = now;

    return;
  }

  publish({ reachable: true, lastAnswerAt: now, maintenance: false });
}

/** A call did not reach the server, or found it being worked on. */
export function noteUnreachable({ maintenance = false } = {}) {
  if (state.reachable === false && state.maintenance === maintenance) return;

  publish({ reachable: false, maintenance });
}

/** What is known now. */
export function getConnection() {
  return { ...state };
}

/** Forgets everything learned, as far as anyone listening is told nothing. For tests, between cases. */
export function resetConnection() {
  Object.assign(state, { reachable: null, lastAnswerAt: null, maintenance: false });
}

/** Tells the listener when what is known changes. Returns a function that stops it. */
export function onConnectionChange(listener) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}
