import { applyScopePriorities } from "./searchClarification.js";
import { buildResearchSpec, continueResearchSpec, inferExplicitModeRequest } from "../config/researchSpec.js";
import { sourceRequirementUpdates } from "../config/sourceRequirements.js";
import { startsIndependentResearchTurn } from "./conversationContext.js";

export function searchScopeTopic(spec, fallback = "") {
  const concepts = (spec?.concepts || []).filter((concept) => concept.required !== false).map((concept) => concept.preferredTerm).filter(Boolean);
  return concepts.length ? concepts.join(" · ") : spec?.topic || fallback;
}

export function searchScopeSummary(spec = {}) {
  const { facets = {}, sourceRequirements = {}, preferredFacets = {}, comparison } = spec || {};
  const { publicationYearFrom, publicationYearTo, peerReviewed } = sourceRequirements;
  const publication = publicationYearFrom && publicationYearTo ? `Published ${publicationYearFrom}–${publicationYearTo}`
    : publicationYearFrom ? `Published since ${publicationYearFrom}` : publicationYearTo ? `Published through ${publicationYearTo}` : "";
  return [
    facets.geography && `Location · ${facets.geography}`,
    facets.population && `Population · ${facets.population}`,
    facets.timePeriod && `Study period · ${facets.timePeriod}`,
    publication,
    facets.method && `Method · ${facets.method}`,
    comparison?.terms?.length === 2 && `Compare · ${comparison.terms.join(" vs. ")}`,
    peerReviewed && "Peer review required",
    ...Object.entries(preferredFacets).map(([key, value]) => `Preferred ${key === "geography" ? "location" : key} · ${value}`),
  ].filter(Boolean);
}

export function previewFollowupScope(text, current, mode, assignmentContext) {
  if (!text.trim() || !current) return null;
  const continues = !startsIndependentResearchTurn(text, true);
  const base = buildResearchSpec(continues ? current.topic : text, {
    modeId: inferExplicitModeRequest(text, mode),
    assignmentContext,
  });
  const spec = continues ? continueResearchSpec(base, current, text, assignmentContext) : base;
  return { continues, topic: searchScopeTopic(spec), scope: searchScopeSummary(spec) };
}

/** A topic edit rebuilds concepts; assignment limits change only when explicitly requested. */
export function reviseSearchTopic(topic, current = {}, mode = "scholarly") {
  const text = String(topic || "").trim();
  const fresh = buildResearchSpec(text, { modeId: inferExplicitModeRequest(text, current.mode || mode) });
  const sourceRequirements = { ...fresh.sourceRequirements, ...current.sourceRequirements, ...sourceRequirementUpdates(text) };
  if (sourceRequirements.publicationYearFrom && sourceRequirements.publicationYearTo && sourceRequirements.publicationYearFrom > sourceRequirements.publicationYearTo) {
    throw new Error("The starting year is later than the ending year. Edit the date requirements in Search strategy.");
  }
  if (text === String(current.topic || "").trim()) return { ...current, sourceRequirements };
  // Keep an explicit preference when the same scope is present in the edited topic.
  const matchingPreferences = Object.fromEntries(Object.entries(current.preferredFacets || {}).filter(([key, value]) => String(fresh.facets?.[key] || "").toLowerCase() === String(value).toLowerCase()).map(([key]) => [key, "preferred"]));
  return applyScopePriorities({ ...fresh, sourceRequirements }, matchingPreferences);
}

/** Transport completion does not imply that the source providers succeeded. */
export function searchRunStatus(payload = {}) {
  const outcomes = Object.values(payload.sourceDiscovery?.lanes || {}).filter((lane) => lane.requested).map((lane) => lane.outcome);
  const hasResults = Boolean(payload.liveResults?.length);
  const failed = outcomes.some((outcome) => ["partial", "error", "timeout", "rate_limited", "cancelled", "unavailable"].includes(outcome));
  if (failed) return hasResults ? "partial" : "provider_error";
  if (hasResults) return "complete";
  if (outcomes.some((outcome) => ["empty", "success"].includes(outcome))) return "empty";
  return "not_searched";
}

/** Add user-supplied scope without inventing facts or discarding the original request. */
export function improveResearchPrompt(topic, scope = {}) {
  const original = String(topic || "").trim();
  if (!original) return "";
  const fields = [["comparison", "versus"], ["population", "among"], ["geography", "in"], ["timePeriod", "during"], ["method", "using"]];
  const additions = fields.flatMap(([key, label]) => {
    const value = String(scope[key] || "").trim();
    return value ? [`${label} ${value}`] : [];
  });
  return [original, ...additions].join("\n");
}

/** Refine a reviewed brief through its structured scope fields. */
export function refineResearchScope(current, scope) {
  const fields = [["population", "Population"], ["geography", "Geography"], ["timePeriod", "Study period"], ["comparison", "Comparison"]];
  const context = fields.flatMap(([key, label]) => {
    const value = scope[key]?.trim();
    return value ? [`${label}: ${value}`] : [];
  }).join("\n");
  const method = scope.method?.trim();
  const next = continueResearchSpec(current, current, method ? `Change method to ${method}` : "", context);
  // A field entered here is a requirement, even if it was previously preferred.
  const priorities = Object.fromEntries(["population", "geography", "method"].filter((key) => scope[key]?.trim()).map((key) => [key, "required"]));
  return Object.keys(priorities).length ? applyScopePriorities(next, priorities) : next;
}
