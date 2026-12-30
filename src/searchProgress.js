// Transient per-request state. Only the server advances search stages.
// The elapsed timer is presentation-only and never manufactures activity.
export const attemptLabels = {
  searching: "Searching", retrying: "Retrying", success: "Returned records",
  empty: "No eligible records", timeout: "Timed out", rate_limited: "Rate limited",
  cancelled: "Cancelled", error: "Provider error",
};

export function progressUpdate(previous, event) {
  const state = previous || { steps: [], lookups: [], terms: [] };
  const stage = event?.stage;
  if (stage === "lookup") {
    if (!Object.hasOwn(attemptLabels, event.status) || !event.provider || !event.query) return state;
    const provider = String(event.provider).slice(0, 64);
    const query = String(event.query).slice(0, 360);
    const key = JSON.stringify([provider, query]);
    const item = { key, provider, query, status: event.status, cached: event.cached === true };
    const lookups = [...state.lookups];
    const index = lookups.findIndex(entry => entry.key === key);
    if (index >= 0) lookups[index] = item;
    else if (lookups.length < 24) lookups.push(item);
    // A slow alternate search can finish while the selected pool is ranked.
    return { ...state, lookups, steps: state.steps.includes("searching") ? state.steps : [...state.steps, "searching"] };
  }
  if (!["understanding", "searching", "ranking", "identity", "reconnecting"].includes(stage)) return state;
  const next = { ...state, steps: [...new Set([...state.steps, stage])] };
  if (stage === "searching") {
    const terms = Array.isArray(event.concepts) ? event.concepts : [];
    next.terms = [...new Set([...terms, event.population].filter(Boolean))].slice(0, 7);
  }
  if (stage === "ranking" && Number.isInteger(event.candidateCount) && event.candidateCount > 0) {
    next.candidateCount = event.candidateCount;
  }
  return next;
}
