import { useEffect, useState } from "react";
import ResearchIcon from "./ResearchIcon.jsx";
import { attemptLabels } from "./searchProgress.js";

export function ActivityHeading({ children }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="activity-heading">
    <span className="activity-waffle" aria-hidden="true">{Array.from({ length: 9 }, (_, i) =>
      <i key={i} style={{ "--diagonal": i % 3 + Math.floor(i / 3) }} />)}</span>
    <strong>{children}</strong><span aria-hidden="true">{elapsed}s</span>
  </div>;
}

function Lookups({ items, interrupted }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="lookup-chips">
    {(expanded ? items : items.slice(0, 4)).map(({ key, provider, query, status, cached }) => {
      const pending = ["searching", "retrying"].includes(status);
      const label = interrupted && pending ? "Unconfirmed" : attemptLabels[status];
      return <details key={key} className="lookup-chip">
        <summary><ResearchIcon name={provider.startsWith("Primo") ? "library" : "globe"} />
          <span><b>{provider.startsWith("Primo") ? "ZSR · Primo" : provider}</b> · {query}</span>
          <ResearchIcon name="next" />
          <small className={pending ? "pending" : ""}>{cached && "Cached · "}{label}</small>
        </summary>
        <div>{query}</div>
      </details>;
    })}
    {items.length > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "Show fewer" : "+" + (items.length - 4) + " more"}
    </button>}
  </div>;
}

export default function LoadingBubble({ progress }) {
  const { steps = [], terms = [], lookups = [], candidateCount } = progress || {};
  const current = steps.at(-1) || "preparing";
  const ranking = candidateCount ? candidateCount + (candidateCount === 1 ? " candidate" : " candidates") : "results";
  const labels = {
    preparing: "Preparing your request",
    understanding: "Identifying search terms",
    searching: lookups.length ? "Searching for sources" : "Preparing source searches",
    ranking: "Ranking " + ranking + " against your question",
    identity: "Checking titles against DOI records",
    reconnecting: "Connection interrupted. Retrying your request",
  };
  return <div className="bubble assistant loading-bubble search-activity">
    <ActivityHeading>Research in progress</ActivityHeading>
    <div className="activity-timeline" role="status" aria-live="polite" aria-atomic="false">
      {(steps.length ? steps : [current]).map(step => {
        const active = step === current;
        const previous = {
          understanding: terms.length ? "Identified search terms" : "Prepared the search",
          searching: "Source searches", ranking: "Ranked " + ranking,
        };
        return <div key={step} className={"activity-step" + (active ? " current" : "")}>
          <span className="activity-marker">{step === "searching" ? <ResearchIcon name="search" /> : <i />}</span>
          <span>{active || current === "reconnecting" ? labels[step] : previous[step] || labels[step]}</span>
          {terms.length > 0 && (step === "understanding" || (step === "searching" && !steps.includes("understanding"))) &&
            <div className="activity-terms">{terms.join(" · ")}</div>}
          {step === "searching" && lookups.length > 0 &&
            <Lookups items={lookups} interrupted={current === "reconnecting"} />}
        </div>;
      })}
    </div>
  </div>;
}
