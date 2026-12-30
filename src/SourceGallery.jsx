import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sourceAuthors, sourceJournal } from "./sourceResultView.js";
import { sourcePublicationYear } from "./sourceAssessment.js";
import { describeSourceRole } from "./sourceLearning.js";
import { sourceKey, whereToStart } from "./whereToStart.js";
import { abstractContent, previewIndices, previewWarning, sourceArtwork, sourceChartData } from "./sourceVisuals.js";
import SourceFitSummary from "./SourceFitSummary.jsx";
import SourceIdentityNotice from "./SourceIdentityNotice.jsx";
import SourceThumbnail from "./SourceThumbnail.jsx";
import ResearchIcon from "./ResearchIcon.jsx";

function ResultCharts({ records, onPreview }) {
  const chart = sourceChartData(records);
  const [selected, setSelected] = useState("");
  const dimensions = [["Publication year", chart.dates], ["Source type", chart.formats]];
  const active = dimensions.flatMap(([title, bins]) =>
    bins.filter(bin => title + bin.label === selected))[0];
  return <div className="record-chart">
    <p><strong>{chart.abstracts} of {records.length}</strong> {records.length === 1 ? "source has" : "sources have"} abstract text. Counts include “Show more”. Choose a bar to see the records.</p>
    <div className="record-chart-grid">
      {dimensions.map(([title, bins]) => <section key={title}>
        <h4>{title}</h4>
        {bins.map(({ label, indices }) => <button type="button" key={label}
          aria-pressed={selected === title + label}
          onClick={() => setSelected(selected === title + label ? "" : title + label)}>
          <span>{label}</span>
          <span className="chart-track"><span style={{ width: indices.length / records.length * 100 + "%" }} /></span>
          <strong>{indices.length}</strong>
        </button>)}
      </section>)}
    </div>
    {active && <section className="chart-records">
      <h4>{active.label} · {active.indices.length}</h4>
      {active.indices.map(index => <button key={sourceKey(records[index])} type="button" onClick={() => onPreview(sourceKey(records[index]))}>
        <ResearchIcon name="eye" />{records[index].title || "Untitled source"}
      </button>)}
    </section>}
    <small>Based on the provider records in this result set. Publication counts do not measure the strength of evidence.</small>
  </div>;
}

function PreviewDialog({ items, index, onPreview, onShowResult, onOpen }) {
  const dialog = useRef(null);
  const body = useRef(null);
  const id = useId();
  const { record, illustration, reason, group } = items[index];
  const abstract = abstractContent(record);
  const role = describeSourceRole(record);
  const title = record.title || "Untitled source";
  const publisher = sourceJournal(record) || record.publisher;
  const url = record.fulfillment?.recordUrl || (record.accessScope === "open-access" &&
    (record.openAccess?.landingPageUrl || record.openAccess?.pdfUrl)) || record.url;
  const show = next => onPreview(sourceKey(items[next].record));
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    element.querySelector("[data-close-preview]")?.focus();
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      trigger?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => { body.current.scrollTop = 0; }, [record.title, index]);
  return createPortal(<dialog ref={dialog} className="source-preview-dialog source-results-workspace" aria-labelledby={id}
    onCancel={event => { event.preventDefault(); onPreview(null); }}
    onClick={event => { if (event.target === event.currentTarget) onPreview(null); }}>
    <header>
      <strong>Source preview</strong>
      <span aria-live="polite">{index + 1} of {items.length}</span>
      <button type="button" aria-label="Previous source" disabled={index === 0} onClick={() => show(index - 1)}><ResearchIcon name="previous" /></button>
      <button type="button" aria-label="Next source" disabled={index === items.length - 1} onClick={() => show(index + 1)}><ResearchIcon name="next" /></button>
      <button type="button" aria-label="Close preview" data-close-preview onClick={() => onPreview(null)}><ResearchIcon name="close" /></button>
    </header>
    <div className="preview-body" ref={body}>
      <SourceThumbnail source={record} illustration={illustration} />
      <div className="preview-copy">
        <div className="preview-type">{role.label} · {sourcePublicationYear(record) || "Undated"}</div>
        <h2 id={id}>{title}</h2>
        <p className="preview-meta">{[sourceAuthors(record), publisher !== title && publisher, record.edition].filter(Boolean).join(" · ")}</p>
        <SourceIdentityNotice source={record} />
        <SourceFitSummary assessment={record.sourceAssessment} />
        {reason && <p className="preview-reason">{reason}</p>}
        <h3>{record.tableScope ? "Public table · Navigator scope note" : !abstract.text ? "Record only" : abstract.partial ? "Abstract excerpt" : "Provider abstract"}</h3>
        <p>{record.tableScope || abstract.text || "The provider supplied no abstract. Open the record to check what this source covers."}</p>
        <p className="preview-meta">{record.abstractSource || record.sourceProvider || "Provider metadata"} · Check the original for context, access and edition. No full text was read.</p>
        {record.doi && <p className="preview-meta">DOI · {record.doi}</p>}
      </div>
    </div>
    <footer>
      <button type="button" onClick={() => {
        onPreview(null);
        window.requestAnimationFrame(() => onShowResult(group));
      }}>Show in results <ResearchIcon name="arrow" /></button>
      {/^https?:\/\//i.test(url || "") && <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => onOpen(record, url)}>Open source <ResearchIcon name="external" /></a>}
    </footer>
  </dialog>, document.body);
}

export default function SourceGallery({ groups, selectRecord, spec, incomplete, previewKey, onPreview, onShowResult, onOpen }) {
  const [charts, setCharts] = useState(false);
  const records = groups.map(selectRecord);
  const guide = whereToStart(records, spec, { incomplete });
  const indexByKey = new Map(records.map((record, index) => [sourceKey(record), index]));
  const picks = (guide?.picks || []).map(pick => indexByKey.get(pick.key)).filter(Number.isInteger);
  // A partial set can still be previewed. Do not imply these are ranked recommendations.
  const featured = previewIndices(records, picks, spec);
  const recommendationsOnly = picks.length === featured.length;
  const used = new Set();
  const art = new Map();
  for (const index of featured) {
    const name = sourceArtwork(records[index], used);
    art.set(index, name);
    used.add(name);
  }
  const items = records.map((record, index) => ({
    record, group: groups[index], illustration: art.get(index) || sourceArtwork(record),
    reason: guide?.picks.find(pick => pick.key === sourceKey(record))?.reason,
  }));
  const index = indexByKey.get(previewKey);
  return <section className="visual-results" aria-label="Explore sources">
    <div className="visual-results-head">
      <h3>{charts ? "Results at a glance" : recommendationsOnly ? "Where to start" : "Source previews"}</h3>
      <div role="group" aria-label="Results display">
        <button type="button" aria-pressed={!charts} onClick={() => setCharts(false)}><ResearchIcon name="cards" />Previews</button>
        <button type="button" aria-pressed={charts} onClick={() => setCharts(true)}><ResearchIcon name="chart" />Charts</button>
      </div>
    </div>
    {guide?.tip && <p className="gallery-tip">{guide.tip}</p>}
    {charts ? <ResultCharts records={records} onPreview={onPreview} /> : <div className="preview-grid" data-count={featured.length}>
      {featured.map(i => {
        const { record, illustration, reason } = items[i];
        const warning = previewWarning(record);
        const abstract = abstractContent(record);
        return <button className="preview-card" key={sourceKey(record)} type="button" aria-haspopup="dialog"
          aria-label={["Preview " + (record.title || "untitled source"), warning || reason].filter(Boolean).join(". ")} onClick={() => onPreview(sourceKey(record))}>
          <SourceThumbnail source={record} illustration={illustration} />
          <span className="preview-card-copy">
            <span className="preview-type">{sourcePublicationYear(record) || "Undated"} · {record.tableScope ? "Public table" : !abstract.text ? "Record only" : abstract.partial ? "Abstract excerpt" : "Abstract available"}</span>
            <strong>{record.title || "Untitled source"}</strong>
            {warning ? <span className="preview-warning">{warning}</span> :
              reason ? <span className="preview-recommendation">{reason}</span> :
              <span className="preview-recommendation">Check relevance and scope in the original.</span>}
            <span className="preview-card-action"><ResearchIcon name="eye" />Preview<ResearchIcon name="arrow" /></span>
          </span>
        </button>;
      })}
    </div>}
    {index != null && <PreviewDialog items={items} index={index} onPreview={onPreview} onShowResult={onShowResult} onOpen={onOpen} />}
  </section>;
}
