import EvidenceNotebook from "./EvidenceNotebook.jsx";
import { ScopePriorityControls } from "./SearchClarification.jsx";
import { applyScopePriorities, scopePriorityRows } from "./searchClarification.js";
import { ResearchPrivacyContext } from "./researchPrivacy.js";
import { ResearchChatContext } from "./researchChatContext.js";
import SourceIdentityNotice from "./SourceIdentityNotice.jsx";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { refineResearchScope, searchScopeSummary, searchScopeTopic } from "./resultSearch.js";
import { getSearchMode } from "../config/libraryLinks.js";
import { extractMethodRequirements } from "../config/researchSpec.js";
import { filterSavedSources, isSavedSource, RESEARCH_ITEM_STATUSES, researchItemKey, sourceForResearchItem } from "./researchWorkspace.js";
import { sourcePublicationYear } from "./sourceAssessment.js";
import CitationExport from "./CitationExport.jsx";
import { sourceTypeLabel, sourceTypeKey } from "./sourceResultView.js";

export const RESULT_VIEWS = [
  { id: "results", label: "Results" },
  { id: "strategy", label: "Search strategy" },
  { id: "saved", label: "Saved sources" },
];

const EMPTY_SCOPE = { population: "", geography: "", timePeriod: "", method: "", comparison: "" };

export function ResultWorkspaceHeader({ id, view, onViewChange, onEditRequirements, topic, researchSpec, mode, busy, onSearch, savedCount = 0 }) {
  const [improving, setImproving] = useState(false);
  const [scope, setScope] = useState(EMPTY_SCOPE);
  const [priorities, setPriorities] = useState({});
  useEffect(() => { setPriorities({}); setScope(EMPTY_SCOPE); }, [researchSpec]);
  const inputId = useId();
  const tabRefs = useRef({});
  const revisedScope = researchSpec && Object.values(scope).some((value) => value.trim()) ? refineResearchScope(researchSpec, scope) : null;
  const refinementLabels = revisedScope ? searchScopeSummary(revisedScope) : [];
  const methodError = scope.method.trim() && !extractMethodRequirements(scope.method).include.length;
  const comparisonError = scope.comparison.trim() && (!/\S\s+(?:vs\.?|versus|and|with)\s+\S/i.test(scope.comparison.trim()) || !revisedScope?.comparison);
  const periodError = /\b(?:published|publication)\b/i.test(scope.timePeriod);
  function runRefinement() {
    if (!revisedScope || busy || methodError || comparisonError || periodError) return;
    const previousLabels = searchScopeSummary(researchSpec);
    const changes = refinementLabels.filter((label) => !previousLabels.includes(label));
    const request = [`Refine this search for ${searchScopeTopic(revisedScope)}.`, ...changes].join("\n").slice(0, 2000);
    setImproving(false);
    setScope(EMPTY_SCOPE);
    onViewChange("results");
    onSearch(request, { mode: revisedScope.mode, researchSpec: revisedScope, changes: changes.length ? changes.map((label) => ({ label: "Scope", after: label })) : [{ label: "Scope", after: "Reviewed current scope" }] });
  }
  function moveTab(event, current) {
    const index = RESULT_VIEWS.findIndex((item) => item.id === current);
    const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? RESULT_VIEWS.length - 1
      : event.key === "ArrowRight" ? (index + 1) % RESULT_VIEWS.length
        : event.key === "ArrowLeft" ? (index + RESULT_VIEWS.length - 1) % RESULT_VIEWS.length : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = RESULT_VIEWS[nextIndex].id;
    onViewChange(next);
    tabRefs.current[next]?.focus();
  }
  return <header className="result-workspace-header">
    <div className="result-scope" aria-label="Current search scope">
      <div className="result-scope-topic"><span>Current search</span><strong>{searchScopeTopic(researchSpec, topic) || "Your research question"}</strong></div>
      <div className="result-active-requirements">
        <span>{getSearchMode(researchSpec?.mode || mode).shortLabel}</span>
        {searchScopeSummary(researchSpec).map((label) => <span key={label}>{label}</span>)}
        <button type="button" onClick={() => { onViewChange("strategy"); onEditRequirements?.(); }}>Edit search</button>
        {onSearch && researchSpec && <button type="button" aria-expanded={improving} aria-controls={improving ? `${inputId}-improve` : undefined} onClick={() => setImproving(!improving)}>Refine prompt</button>}
      </div>
    </div>
    {onSearch && improving && <div className="prompt-improvement">
      <section id={`${inputId}-improve`} aria-label="Prompt refinement">
        <strong>Refine the current search</strong>
        <p>Enter only what you want to change. Blank fields keep the current scope.</p>
        <div className="prompt-scope-fields">{[
          ["population", "Population", "e.g. undergraduate students"],
          ["geography", "Location", "e.g. United States"],
          ["timePeriod", "Study period", "e.g. 2015–2020"],
          ["method", "Study method", "e.g. systematic reviews"],
          ["comparison", "Groups or approaches to compare", "e.g. online vs. in-person teaching"],
        ].map(([key, label, hint]) => <label key={key}>{label}<input value={scope[key]} maxLength={120} placeholder={hint} onChange={(event) => setScope({ ...scope, [key]: event.target.value })} /></label>)}</div>
        {revisedScope && <div className="refinement-scope-summary"><strong>Scope after these edits</strong><p>{refinementLabels.join("  •  ") || "No scope filters"}</p></div>}
        <button type="button" disabled={Boolean(busy || !revisedScope || methodError || comparisonError || periodError)} onClick={runRefinement}>Apply & search</button>
        {methodError && <p>Try a recognized design, such as a systematic review, meta-analysis, or randomized trial.</p>}
        {comparisonError && <p>Enter two sides, such as “online vs. in-person classes.”</p>}
        {periodError && <p>Use Edit search to change publication dates. Study period refers to the years covered by the research.</p>}
      </section>
    </div>}
    {onSearch && scopePriorityRows(researchSpec).length > 0 && <details className="scope-priority-editor"><summary>Required criteria & preferences</summary><ScopePriorityControls spec={researchSpec} priorities={priorities} onChange={setPriorities} /><button type="button" className="scope-apply" disabled={busy || !Object.keys(priorities).length} onClick={() => {
      const next = applyScopePriorities(researchSpec, priorities);
      onViewChange("results"); onSearch(`Search for sources on: ${next.topic}`, { researchSpec: next, mode: next.mode, changes: [{ label: "Scope priorities", after: "Updated required criteria and preferences" }] });
    }}>Apply & search</button></details>}
    <nav className="result-view-tabs" role="tablist" aria-label="Research results views">
      {RESULT_VIEWS.map((item) => <button key={item.id} type="button" role="tab" id={`${id}-tab-${item.id}`} aria-selected={view === item.id} aria-controls={`${id}-panel-${item.id}`} tabIndex={view === item.id ? 0 : -1} ref={(node) => { tabRefs.current[item.id] = node; }} onClick={() => onViewChange(item.id)} onKeyDown={(event) => moveTab(event, item.id)}>{item.label}{item.id === "saved" && savedCount > 0 && <span>{savedCount}</span>}</button>)}
    </nav>
  </header>;
}

export function SavedSourcesView({ items = [], onManage, onSourceEvent, onRemove, onUpdate, removedItem, onUndoRemove, renderExtra }) {
  const privateMode = useContext(ResearchPrivacyContext);
  const discussSources = useContext(ResearchChatContext);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const sources = items.filter(isSavedSource);
  const visible = filterSavedSources(items, query, status);
  return <section className="saved-results-view" aria-label="Saved sources">
    <div className="saved-results-heading"><h3>Saved sources <span>{sources.length}</span></h3>
      <div>{onManage && <button type="button" onClick={onManage}>Compare & review</button>}
      {discussSources && visible.some((item) => item.sourceRecord?.researchChatToken) && <button type="button" onClick={() => discussSources(visible.map((item) => item.sourceRecord || item).filter((source) => source.researchChatToken).slice(0, 6))}>Discuss saved sources</button>}
      {visible.length > 0 && <CitationExport sources={visible.map(sourceForResearchItem)} filename="saved-sources" label={`Export ${visible.length} ${visible.length === 1 ? "citation" : "citations"}`} description="Export saved source citations" onExport={(exported) => exported.forEach((result) => onSourceEvent?.("exported", { sourceId: result.doi || result.url || researchItemKey(result) }))} />}</div>
    </div>
    <p className="saved-collection-help">{privateMode ? "Private shortlist. Export a backup before ending this session or reloading." : "Your shortlist for this research topic. Saved in this browser; export a backup from Review to keep your notes."}</p>
    {removedItem && <div className="saved-undo" role="status"><span>Unsaved “{removedItem.title}”.</span><button type="button" onClick={onUndoRemove}>Undo unsave</button></div>}
    {sources.length > 0 && <div className="saved-collection-filters">
      <label>Find a saved source<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title, author or your notes" /></label>
      <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All saved sources</option>{RESEARCH_ITEM_STATUSES.map((value) => <option key={value.id} value={value.id}>{value.label}</option>)}</select></label>
    </div>}
    {!sources.length ? <div className="saved-collection-empty"><strong>A home for your sources</strong><p>Choose Save on a result. Return here to add notes, build your shortlist and export citations.</p></div>
      : !visible.length ? <div className="saved-collection-empty"><p>No saved sources match these filters.</p><button type="button" onClick={() => { setQuery(""); setStatus("all"); }}>Clear filters</button></div> : <>
      <p className="saved-visible-count" role="status">Showing {visible.length} of {sources.length} saved sources</p>
      <ul>{visible.map((item) => {
        const source = item.sourceRecord || item;
        return <li key={item.id || item.url || item.title}>
          <div className="saved-source-title"><div><span className="saved-source-type">{sourceTypeLabel(sourceTypeKey(source))}</span>
          {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => onSourceEvent?.("source_opened", { sourceId: item.url || item.id })}>{item.title}</a> : <strong>{item.title}</strong>}</div>
          {onRemove && <button type="button" onClick={() => onRemove(item)} aria-label={`Unsave ${item.title}`}>Unsave</button>}</div>
          {discussSources && source.researchChatToken && <button type="button" onClick={() => discussSources([source])}>Discuss this source</button>}
          <p>{[source.author, sourcePublicationYear(source), source.edition, source.containerTitle].filter(Boolean).join(" · ") || "Open the record to check citation details."}</p>
          <SourceIdentityNotice source={source} />
          {onUpdate && <label className="saved-source-status">Status<select value={item.status} onChange={(event) => onUpdate(item, { status: event.target.value })}>{RESEARCH_ITEM_STATUSES.map((value) => <option key={value.id} value={value.id}>{value.label}</option>)}</select></label>}
          {onUpdate ? <details className="saved-source-notes"><summary>My notes{item.notes ? " · added" : ""}</summary><label>Reading notes<textarea rows={3} maxLength={4000} value={item.notes || ""} onChange={(event) => onUpdate(item, { notes: event.target.value })} placeholder="Why it may help, useful pages, claims to check…" /></label><small>{privateMode ? "Kept only for this private session." : "Saved automatically in this browser."}</small></details> : item.notes && <p className="saved-result-note">{item.notes}</p>}
          {onUpdate && <EvidenceNotebook item={item} onChange={(evidenceEntries) => onUpdate(item, { evidenceEntries })} />}
          {renderExtra?.(item)}
        </li>;
      })}</ul></>}
  </section>;
}

export function LocalStudyPanel({ enabled, onToggle, onExport, onClear }) {
  return <details className="local-study-panel">
    <summary>Usability session</summary>
    <p>Optional, browser-only timing for a review session. No topics, titles, or events are sent to a server. Mark a result useful only after checking it.</p>
    <label><input type="checkbox" checked={enabled} onChange={(event) => onToggle(event.target.checked)} /> Record this session locally</label>
    <div><button type="button" onClick={onExport}>Export session</button><button type="button" onClick={onClear}>Clear session</button></div>
  </details>;
}
