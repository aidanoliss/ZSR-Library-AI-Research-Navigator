import { useId, useState } from "react";
import { RECORDED_STATISTIC_FIELD_LIMITS, RECORDED_STATISTIC_LABELS } from "./researchWorkspace.js";

const FIGURE_FIELDS = [
  ["measure", "What the figure measures", "e.g. Share of households with broadband", true],
  ["value", "Value as reported", "e.g. 74.5", true],
  ["units", "Units", "e.g. %, USD millions"],
  ["period", "Year or period measured", "e.g. 2023 or FY 2021–2024"],
  ["population", "Population or market", "e.g. Rural households"],
  ["geography", "Geography", "e.g. North Carolina"],
  ["location", "Page, table, or section", "e.g. p. 12, table 3"],
];

export function RecordStatisticForm({ report, statistic, onSave, onCancel }) {
  const [error, setError] = useState("");
  const errorId = useId();

  function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      onSave(report || { title: data.title, url: data.url }, { ...data, id: statistic?.id });
      event.currentTarget.reset();
      setError("");
    } catch (cause) {
      setError(cause.message);
    }
  }

  return <form className="workspace-figure-form" onSubmit={submit} aria-describedby={error ? errorId : undefined}>
    {!report && <div className="workspace-form-grid">
      <label className="wide">Original report title<input name="title" maxLength={1000} required /></label>
      <label className="wide">Original report link<input name="url" type="url" maxLength={2048} required placeholder="https://" /></label>
    </div>}
    <div className="workspace-form-grid">
      {FIGURE_FIELDS.map(([name, label, placeholder, required]) => <label key={name} className={name === "measure" ? "wide" : undefined}>{label}
        <input name={name} placeholder={placeholder} maxLength={RECORDED_STATISTIC_FIELD_LIMITS[name]} required={required} defaultValue={statistic?.[name]} />
      </label>)}
      <label>How the report describes it
        <select name="basis" defaultValue={statistic?.basis || "unknown"}>
          {Object.entries(RECORDED_STATISTIC_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="workspace-figure-actions">
      <button type="submit" className="workspace-save-figure">{statistic ? "Save changes" : "Save figure"}</button>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
    </div>
    {error && <p id={errorId} role="alert" className="workspace-action-error">{error}</p>}
  </form>;
}

export function RecordedStatistics({ item, onSave, onRemove }) {
  const [editing, setEditing] = useState(null);
  const figures = item.recordedStatistics || [];
  if (!figures.length) return null;

  return <details className="workspace-item-notes workspace-figures">
    <summary>Recorded figures ({figures.length})</summary>
    <p className="workspace-figure-help">You entered these figures. Check the original report before citing them.</p>
    <ul className="workspace-figure-list">
      {figures.map((figure) => <li key={figure.id}>
        {editing === figure.id ? <RecordStatisticForm report={item} statistic={figure} onSave={(report, value) => { onSave(report, value); setEditing(null); }} onCancel={() => setEditing(null)} /> : <>
          <div className="workspace-figure-heading"><strong>{figure.measure}</strong><span>{RECORDED_STATISTIC_LABELS[figure.basis]}</span></div>
          <p className="workspace-figure-value">{[figure.value, figure.units].filter(Boolean).join(" ")}</p>
          <dl className="workspace-figure-context">
            {[
              ["Period", figure.period], ["Population or market", figure.population],
              ["Geography", figure.geography], ["Page or table", figure.location],
            ].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <div className="workspace-figure-actions">
            <button type="button" onClick={() => setEditing(figure.id)} aria-label={`Edit figure: ${figure.measure}`}>Edit</button>
            <button type="button" onClick={() => onRemove(item.id, figure.id)} aria-label={`Remove figure: ${figure.measure}`}>Remove</button>
          </div>
        </>}
      </li>)}
    </ul>
  </details>;
}
