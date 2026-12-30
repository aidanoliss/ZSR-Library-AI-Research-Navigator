import { SOURCE_KINDS } from "../config/resourceCapabilities.js";
import { canonicalGeography, normalizeGeographyAbbreviations } from "../config/geography.js";
import { rankSourceResults } from "./sourceRelevance.js";

// Public, table-level records checked against the publisher. No scraped
// findings or generated abstracts. Scope notes are Navigator annotations.
// Keep the coverage deliberately narrow until another table is reviewed.
const tables = [
  {
    title: "U.S. Study Abroad for Academic Credit Trends",
    author: "Institute of International Education",
    containerTitle: "Open Doors",
    url: "https://opendoorsdata.org/data/us-study-abroad/u-s-study-abroad-for-academic-credit-trends/",
    subjects: ["United States", "Students studying abroad", "Study abroad participation", "Academic credit", "Annual student counts"],
    tableScope: "National totals for U.S. students earning academic credit abroad, 1989/90–2024/25. Use the historical data download to compare years.",
    topic: /\b(?:stud(?:y|ying|ied)|education) abroad\b/i,
    unsupported: /\b(?:destination|major|gender|race|age|ethnicity|state|international students?|non[- ]?credit|percentage|share|proportion|rate)\b/i,
    populations: ["", "students", "college students", "university students"],
  },
  {
    title: "Residence while enrolled: Percentage distribution of undergraduates, 2015–16 (Table 3.9)",
    author: "National Center for Education Statistics",
    containerTitle: "Profile of Undergraduate Students",
    date: "2019",
    url: "https://nces.ed.gov/pubs2019/2019467.pdf#page=117",
    subjects: ["United States", "College students", "Student housing", "Living arrangements", "Students who live on campus", "Off campus with parents", "Off campus without parents", "Family residence"],
    tableScope: "Historical U.S. undergraduate data for 2015–16. Table 3.9 on page 117 separates on-campus housing, living with parents and other off-campus housing. Check the definition of parents before generalizing to all family households.",
    topic: /\b(?:on[- ]campus|off[- ]campus|residence while enrolled|living arrangements|living with parents)\b/i,
    unsupported: /\b(?:today|now|current(?:ly)?|latest|recent|graduate students?|international students?|costs?|rent|prices?|how many|counts?)\b/i,
    populations: ["", "college students", "university students", "undergraduates", "undergraduate students"],
  },
];

export const PUBLIC_TABLE_INDEX = "Navigator public tables";

export function publicStatistics(spec) {
  const { facets = {}, sourceRequirements = {}, methodRequirements = {} } = spec || {};
  if (spec?.mode !== "data" || spec.knownItem || spec.comparison || spec.excludedTerms?.length
    || facets.timePeriod || facets.method || methodRequirements.include?.length || methodRequirements.exclude?.length
    || sourceRequirements.peerReviewed || !spec.concepts?.some(c => c.required !== false)
    || spec.concepts.some(c => c.exactPhrase) || canonicalGeography(facets.geography) !== "United States") return [];
  const topic = normalizeGeographyAbbreviations(spec.topic || "");
  if (/\b(?:19\d{2}|20\d{2}|compare|versus|vs|datasets?|raw data|microdata)\b/i.test(topic)) return [];
  const candidates = tables.filter(table => table.topic.test(topic) && !table.unsupported.test(topic)
    && table.populations.includes((facets.population || "").toLowerCase())
    && (table.date || !(sourceRequirements.publicationYearFrom || sourceRequirements.publicationYearTo)))
    .map(({ topic, unsupported, populations, ...record }) => ({
      ...record, sourceProvider: PUBLIC_TABLE_INDEX, sourceKind: SOURCE_KINDS.STATISTICS,
      type: "Statistics", sourceMode: "data", accessScope: "library", peerReviewed: false,
      provenance: { provider: PUBLIC_TABLE_INDEX, recordType: "Statistics", metadataOnly: true, tableGeography: "United States", checkedOn: "2026-12-30" },
    }));
  // Every required concept must match even without generated synonyms.
  // Apply the normal source and date checks before joining the catalog pool.
  return rankSourceResults(candidates, { ...spec, concepts: spec.concepts.map(c => ({ ...c, synonyms: [] })) });
}
