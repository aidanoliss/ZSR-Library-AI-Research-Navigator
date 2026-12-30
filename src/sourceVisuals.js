import { sourcePublicationYear } from "./sourceAssessment.js";
import { sourceTypeKey, sourceTypeLabel } from "./sourceResultView.js";

// Illustrations are local editorial art. They never enter citation or evidence data.
const themes = [
  [/\b(tree\w*|climate|forest\w*|park[s]?|ecolog\w*|urban|environment\w*|canopy|plant\w*|temperature\w*)\b/i, "canopy"],
  [/\b(health\w*|sunscreen|medical|care|skin|biolog\w*|exercise|fitness|therap\w*|clinical|cancer|nutrition|pubmed|medicine|psycholog\w*|science\w*)\b/i, "science"],
  [/\b(comput\w*|artificial intelligence|ai|software|algorithm\w*|technology|digital|data|online|media|internet|device\w*|apps?|network\w*)\b/i, "network"],
  [/\b(world|international|global\w*|sanction\w*|trade|travel\w*|abroad|migration|foreign|diploma\w*|countr\w*)\b/i, "globe"],
  [/\b(book\w*|textbook\w*|literature|writing|language|history|jstor|archiv\w*|library|libraries|humanities|reading)\b/i, "books"],
  [/\b(education|universit\w*|school\w*|policy|government|legal|econom\w*|college\w*|law|campus|students?)\b/i, "campus"],
];

export function sourceArtwork(source, used = new Set()) {
  const related = themes.filter(([pattern]) => pattern.test(source?.title || "")).map(([, name]) => name);
  const choices = [...related, "books", "campus", "globe"];
  return choices.find(name => !used.has(name)) || choices[0];
}

export function abstractContent(record) {
  const text = String(record.abstractText || "").trim();
  const excerpt = String(record.abstractExcerpt || "").trim();
  return { text: text || excerpt, partial: !text || Boolean(record.abstractTruncated) };
}

// Input is the filtered, edition-selected set, including items behind Show more.
export function sourceChartData(records) {
  function groups(key, label) {
    const bins = new Map();
    records.forEach((record, index) => {
      const value = key(record);
      if (!bins.has(value)) bins.set(value, { label: label(value), indices: [] });
      bins.get(value).indices.push(index);
    });
    return [...bins.values()];
  }
  return {
    dates: groups(sourcePublicationYear, year => year ? String(year) : "Undated")
      .sort((a, b) => (Number(a.label) || Infinity) - (Number(b.label) || Infinity)),
    formats: groups(sourceTypeKey, sourceTypeLabel).sort((a, b) => b.indices.length - a.indices.length),
    abstracts: records.filter(record => abstractContent(record).text).length,
  };
}

// Fixed source snapshot. Each numeric bar links to its own published count.
export const studyAbroadTotals = [
  { year: "2022/23", value: 280716, href: "https://www.iie.org/news/us-hosts-more-than-1-1-million-intl-students-at-higher-education-institutions-all-time-high/" },
  { year: "2023/24", value: 298180, href: "https://www.iie.org/news/open-doors-2025-press-release/" },
  { year: "2024/25", value: 313824, href: "https://opendoorsdata.org/annual-release/u-s-study-abroad/" },
];
