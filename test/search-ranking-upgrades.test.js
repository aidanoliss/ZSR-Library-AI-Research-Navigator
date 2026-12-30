import test from "node:test";
import assert from "node:assert/strict";
import { buildResearchSpec, researchSpecQuery, looseConcept } from "../config/researchSpec.js";
import { sourceQueryVariants } from "../config/searchQueries.js";
import { applyRerankScores, rerankSources, rerankEnabled } from "../server/sourceRerank.js";
import { expandSpecWithSuggestions, expandedSearchSpec, searchExpansionEnabled, clearSearchTermCache } from "../server/searchTermSuggestions.js";

test("extracted descriptive phrases are required words, not exact phrases", () => {
  assert.equal(researchSpecQuery(buildResearchSpec("effects of gentrification on long-term residents in Atlanta")), "gentrification AND (long-term AND residents) AND Atlanta");
  assert.match(researchSpecQuery(buildResearchSpec("remote learning during COVID and student achievement gaps")), /\(student AND achievement AND gaps\)/);
  assert.match(researchSpecQuery(buildResearchSpec("medieval plague and religious responses")), /\(religious AND responses\)/);
});

test("names, established two-word terms, vocabulary and quoted text stay exact", () => {
  assert.match(researchSpecQuery(buildResearchSpec("Toni Morrison and the theme of memory")), /"Toni Morrison"/);
  assert.equal(researchSpecQuery(buildResearchSpec("urban heat islands and public health")), '"urban heat islands" AND "public health"');
  assert.match(researchSpecQuery(buildResearchSpec('"student achievement gaps" after the pandemic')), /"student achievement gaps"/);
  assert.equal(looseConcept({ preferredTerm: "rent control", source: "parsed" }), false);
  assert.equal(looseConcept({ preferredTerm: "social media", source: "controlled-vocabulary" }), false);
  for (const query of sourceQueryVariants(buildResearchSpec("effects of gentrification on long-term residents in Atlanta"))) assert.doesNotMatch(query, /"long-term residents"/, query);
});

const records = Array.from({ length: 6 }, (_, index) => ({ title: `Record ${index + 1}`, type: "article", doi: `10.1/${index}` }));

test("re-ranking orders by score, keeps metadata order for ties, and never adds records", () => {
  const ordered = applyRerankScores(records, { scores: [{ i: 1, s: 1 }, { i: 2, s: 3 }, { i: 3, s: 0 }, { i: 4, s: 3 }, { i: 5, s: 2 }, { i: 6, s: 1 }, { i: 9, s: 3 }] });
  assert.deepEqual(ordered.map((record) => record.title), ["Record 2", "Record 4", "Record 5", "Record 1", "Record 6", "Record 3"]);
  assert.equal(ordered.length, records.length);
  assert.deepEqual(ordered[0].aiRelevance, { score: 3, scale: 3, method: "ai-rerank" });
  assert.equal(applyRerankScores(records, { scores: [{ i: 1, s: 3 }] }), null, "too few valid scores leaves the metadata order");
  assert.equal(applyRerankScores(records, { scores: records.map((_, i) => ({ i: i + 1, s: 9 })) }), null, "out-of-range scores are ignored");
});

test("AI can reorder sources within a fit tier and cannot promote an unverified source over supported ones", () => {
  const topic = { status: "meets", missingConcepts: [] };
  const complete = { ...records[0], matchExplanation: topic, sourceAssessment: { status: "meets" } };
  const unknown = { ...records[1], matchExplanation: topic, sourceAssessment: { status: "unverified" } };
  const better = { ...complete, ...records[2] };
  const ordered = applyRerankScores([complete, unknown, better], {
    scores: [{ i: 1, s: 0 }, { i: 2, s: 3 }, { i: 3, s: 2 }],
  });
  assert.deepEqual(ordered.map((source) => source.doi), [better.doi, complete.doi, unknown.doi]);
});

test("re-ranking is skipped for known items, small pools, no key or the off switch, and survives provider failure", async () => {
  const spec = buildResearchSpec("ocean acidification and coral reefs");
  const env = { GEMINI_API_KEY: "k" };
  let calls = 0;
  const failing = async () => { calls += 1; throw new Error("down"); };
  assert.deepEqual((await rerankSources(records, buildResearchSpec("Find the book Beloved by Toni Morrison"), { env, fetchImpl: failing })).reranked, false);
  assert.equal((await rerankSources(records.slice(0, 2), spec, { env, fetchImpl: failing })).reranked, false);
  assert.equal(rerankEnabled({ GEMINI_API_KEY: "k", AI_RERANK: "off" }), false);
  assert.equal(rerankEnabled({}), false);
  assert.equal(calls, 0);
  const failed = await rerankSources(records, spec, { env, fetchImpl: failing });
  assert.equal(failed.reranked, false);
  assert.deepEqual(failed.results, records);
  const reply = { scores: records.map((_, i) => ({ i: i + 1, s: i === 5 ? 3 : 1 })) };
  const ok = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }) });
  const reranked = await rerankSources(records, spec, { env, fetchImpl: ok });
  assert.equal(reranked.reranked, true);
  assert.equal(reranked.results[0].title, "Record 6");
});

test("synonym expansion widens concepts without changing the brief's requirements", () => {
  const spec = buildResearchSpec("peer-reviewed studies since 2020 on sleep and memory, no meta-analyses");
  const expanded = expandSpecWithSuggestions(spec, { concepts: [{ term: "sleep", conceptId: spec.concepts[0].id, synonyms: ["sleep quality", "sleep duration"] }], related: [] });
  for (const field of ["topic", "mode", "methodRequirements", "sourceRequirements", "excludedTerms", "facets", "sourceContract", "safety"]) assert.deepEqual(expanded[field], spec[field], field);
  assert.ok(expanded.concepts[0].synonyms.includes("sleep quality"));
  assert.equal(expanded.searchExpansion, "full-synonyms");
  assert.notEqual(expanded.planHash, spec.planHash);
  assert.equal(expanded.correctedByStudent, undefined, "an automatic expansion is not a student correction");
});

test("synonym expansion is skipped for known items, without a key, or when switched off", async () => {
  clearSearchTermCache();
  assert.equal(searchExpansionEnabled({ GEMINI_API_KEY: "k", AI_SEARCH_EXPANSION: "off" }), false);
  assert.equal(await expandedSearchSpec(buildResearchSpec("Find the book Beloved by Toni Morrison"), { env: { GEMINI_API_KEY: "k" } }), null);
  assert.equal(await expandedSearchSpec(buildResearchSpec("sleep and memory"), { env: {} }), null);
  assert.equal(await expandedSearchSpec(buildResearchSpec("sleep and memory"), { env: { GEMINI_API_KEY: "k" }, fetchImpl: async () => { throw new Error("down"); } }), null, "a provider failure keeps the rules-based search");
});

import { rankSourceResults } from "../server/sourceRelevance.js";
import { relatedStudiesSpec } from "../src/resultDiscovery.js";

test("classroom variants retain population, agency, geography and quoted phrases", () => {
  const spec = buildResearchSpec("Find studies on whether progress tracking and deadline reminders help college students complete assignments.");
  const variants = sourceQueryVariants(spec);
  assert.ok(variants.some(q => q.includes("assignment completion") && q.includes("due date reminders") && q.includes("progress monitoring")));
  for (const query of variants) assert.match(query, /"college students"/);
  assert.equal(rankSourceResults([{ title: "Progress monitoring and due date reminders for assignment completion among college students", type: "article" }], spec).length, 1);
  const wearable = relatedStudiesSpec(buildResearchSpec("What drives wearable fitness device adoption among U.S. college students?"));
  assert.ok(sourceQueryVariants(wearable).every(q => q.includes("United States") && q.includes("college students")));
  assert.equal(rankSourceResults([{ title: "Fitness tracker adoption among U.S. college students", type: "article" }], wearable).length, 1);
  assert.equal(rankSourceResults([{ title: "Measuring sleep using fitness trackers among U.S. college students", type: "article" }], wearable).length, 0);
  const travel = buildResearchSpec("How do college students use social media when planning travel abroad?");
  assert.ok(sourceQueryVariants(travel).some(q => q.includes("international travel planning") && q.includes("social media")));
  const quoted = buildResearchSpec('How do college students use "digital tools" for "career planning"?');
  const expanded = expandSpecWithSuggestions(quoted, { concepts: [{ term: "career planning", synonyms: ["career exploration"] }] });
  assert.ok(sourceQueryVariants(expanded).every(q => q.includes('"career planning"') && !q.includes("career exploration")));
});

test("usage questions prefer observed behavior to building a tool without changing other questions", () => {
  const studies = ["Design and implementation of digital tools for career planning among college students", "College students’ use of digital tools for career planning"].map(title => ({ title, type: "article" }));
  const usage = buildResearchSpec("How do college students use digital tools for career planning?");
  assert.ok(sourceQueryVariants(usage).some(query => query.includes("usage patterns") && query.includes('"college students"') && query.includes('"career planning"')));
  assert.equal(rankSourceResults(studies, usage)[0].title, studies[1].title);
  const neutral = buildResearchSpec("Digital tools for career planning among college students");
  assert.equal(rankSourceResults(studies, neutral)[0].title, studies[0].title);
});

import { applyAssistedInterpretation } from "../config/researchSpec.js";

test("why questions search studies first while reports, frequency and explicit filters stay intact", () => {
  for (const question of ["Why do young adults skip sunscreen?", "What drives adoption of wearable fitness technology?", "What motivates young consumers to buy hydration supplements?", "What predicts fitness app adoption?"]) {
    assert.equal(buildResearchSpec(question).mode, "scholarly", question);
    assert.equal(buildResearchSpec(question, { modeId: "data" }).mode, "data");
  }
  for (const question of ["How often do young adults skip sunscreen?", "Show reports on consumer motivations for buying sunscreen", "How have purchasing trends for pet technology changed in the United States?"]) {
    assert.equal(buildResearchSpec(question).mode, "data", question);
  }
  const spec = buildResearchSpec("Find peer-reviewed studies on why college athletes skip sunscreen. Published since 2021.");
  assert.equal(spec.sourceRequirements.peerReviewed, true);
  assert.equal(spec.sourceRequirements.publicationYearFrom, 2021);
  assert.equal(spec.facets.population, "college athletes");
  const variants = sourceQueryVariants(spec);
  assert.ok(variants.every(q => q.includes("college athletes")));
  assert.ok(variants.some(q => q.includes("barriers") && q.includes("collegiate athletes")));
  const lead = { title: "Sunscreen use and availability among collegiate athletes", type: "article", date: "2023", peerReviewed: true, abstractText: "We surveyed college athletes. Limited availability was a barrier to sunscreen use." };
  assert.equal(rankSourceResults([lead, { ...lead, title: "Earlier study", date: "2019" }], spec).length, 1);
});

test("AI alternatives retain the action and location, even when a broader term would retrieve more records", () => {
  const travel = buildResearchSpec("How do college students use social media when planning travel abroad?");
  const expanded = expandSpecWithSuggestions(travel, { concepts: [{ term: "planning travel abroad", synonyms: ["trip planning", "outbound travel planning"] }] });
  assert.ok(sourceQueryVariants(expanded).some(q => q.includes("outbound travel planning")));
  assert.equal(rankSourceResults([{ title: "Social media for domestic trip planning among college students", type: "article" }], expanded).length, 0);
  const adoption = buildResearchSpec("What drives wearable fitness device adoption among U.S. college students?");
  const interpreted = applyAssistedInterpretation(adoption, { concepts: [
    { preferredTerm: "wearable fitness devices" }, { preferredTerm: "adoption", synonyms: ["usage", "uptake"] }
  ] });
  assert.deepEqual(interpreted.concepts[1].synonyms, ["uptake"]);
  assert.equal(rankSourceResults([{ title: "Fitness tracker usage in exercise research", type: "article" }], interpreted).length, 0);
  const textbooks = buildResearchSpec("What is the U.S. market size for used college textbooks?");
  assert.equal(applyAssistedInterpretation(textbooks, { concepts: [{ preferredTerm: "used textbooks" }] }), textbooks);
});

test("destination decisions retain travel scope and distinguish international from domestic evidence", () => {
  const spec = buildResearchSpec("How do college students use social media when planning travel abroad?");
  const queries = sourceQueryVariants({ ...spec, excludedTerms: ["business travel"] });
  assert.ok(queries.slice(0, 3).some(q => q.includes("outbound") && q.includes("destination choice")));
  assert.ok(queries.every(q => q.includes("college students") && q.includes('NOT "business travel"') && q.includes("social media")));
  const record = { title: "Social media and student tourism", type: "article", abstractText: "We interviewed university students about international destination choices." };
  const domestic = { ...record, title: "Social media in domestic travel", abstractText: "We surveyed students about domestic destination choices." };
  assert.deepEqual(rankSourceResults([domestic, record], spec).map(item => item.title), [record.title]);
});

test("wearable technology alone does not establish a fitness use or the country of the sample", () => {
  const base = buildResearchSpec("What drives wearable fitness device adoption among U.S. college students?");
  const spec = applyAssistedInterpretation(base, { concepts: [
    { preferredTerm: "wearable fitness device", synonyms: ["smartwatch", "wearable technology", "activity tracker"] },
    { preferredTerm: "adoption", synonyms: ["acceptance"] }
  ] });
  assert.deepEqual(spec.concepts[0].synonyms, ["fitness tracker", "activity tracker"]);
  const local = { title: "Adoption of activity trackers by U.S. college students", type: "article" };
  const abroad = { title: "Fitness tracker adoption among students", type: "article", abstractText: "This study examines the impact of prices on adoption among students of tertiary institutions in Malaysia." };
  const unrelated = { title: "Acceptance of wearable technology for neurofeedback", type: "article" };
  assert.deepEqual(rankSourceResults([abroad, unrelated, local], spec).map(item => item.title), [local.title]);
  const mixed = { ...abroad, abstractText: "This study compares students in the United States with students in Malaysia." };
  assert.equal(rankSourceResults([mixed], spec).length, 1);
});

test("issue introductions cannot impersonate a study through pooled abstract keywords", () => {
  const spec = buildResearchSpec("How do college students use social media when planning travel abroad?");
  const issue = { type: "article", title: "EDITORIAL", abstractText: "In this issue one article covers use of social media. The next concerns international travel planning." };
  const study = { type: "article", title: "Social media and international travel planning among college students" };
  assert.deepEqual(rankSourceResults([issue, study], spec).map(s => s.title), [study.title]);
  assert.equal(rankSourceResults([issue], { ...spec, topic: "Find editorials about international travel planning and social media" }).length, 1);
});
