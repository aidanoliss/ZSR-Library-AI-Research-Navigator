import test from "node:test";
import assert from "node:assert/strict";
import { relatedStudiesSpec, buildMarketSearchPhrase, buildResultQueryOptions, resultQueryFilters, resultSearchVocabulary } from "../src/resultDiscovery.js";
import { applyAssistedInterpretation, buildResearchSpec, researchFacetExpressions } from "../config/researchSpec.js";
import { validateCompiledQuery } from "../config/queryCompiler.js";

test("market starter phrases preserve relevant keywords, geography and population", () => {
  const spec = {
    concepts: [{ preferredTerm: "fitness apps" }, { preferredTerm: "college students" }, { preferredTerm: "wearables", required: false }],
    facets: { geography: "United States", population: "College students" },
  };
  assert.equal(buildMarketSearchPhrase(spec), "fitness apps College students United States");
  assert.equal(spec.concepts.length, 3);
});

test("market starter phrases preserve an explicit exact phrase and exclusion", () => {
  const spec = {
    concepts: [{ preferredTerm: "food delivery", exactPhrase: true }],
    facets: { geography: "North Carolina" },
    excludedTerms: ["restaurants"],
  };
  assert.equal(buildMarketSearchPhrase(spec), '"food delivery" AND "North Carolina" AND NOT restaurants');
});

test("result query variants preserve comparison groups, method exclusions, and assignment filters", () => {
  const spec = buildResearchSpec("Sanctions and their impact on authoritarian regimes vs democracies. I do not want systematic reviews.", { modeId: "scholarly" });
  spec.sourceRequirements = { peerReviewed: true, publicationYearFrom: 2020, publicationYearTo: 2026 };
  const before = JSON.stringify(spec);
  const options = buildResultQueryOptions(spec);
  assert.ok(options.length >= 3);
  for (const { query } of options) {
    assert.equal(validateCompiledQuery(query, spec).valid, true, query);
    for (const facet of researchFacetExpressions(spec)) assert.ok(query.includes(facet), query);
    assert.match(query, /sanctions/i);
    assert.match(query, /\(.*authoritarian.* OR .*democrac.*\)/i);
    assert.match(query, /NOT .*systematic/i);
  }
  assert.deepEqual(resultQueryFilters(spec), ["Peer-reviewed sources", "Published 2020–2026"]);
  assert.equal(JSON.stringify(spec), before, "presentation cannot mutate the reviewed interpretation");
});

test("explicit phrases are not relaxed or synonym-expanded", () => {
  const spec = { concepts: [
    { id: "a", preferredTerm: "social media", exactPhrase: true, synonyms: ["social platforms"], required: true },
    { id: "b", preferredTerm: "college students", synonyms: ["undergraduates"], required: true },
  ], facets: { geography: "North Carolina" } };
  const options = buildResultQueryOptions(spec);
  assert.ok(options.length > 1);
  for (const { query } of options) {
    assert.match(query, /"social media"/);
    assert.doesNotMatch(query, /social platforms/);
    assert.match(query, /"North Carolina"/);
    assert.ok(query.includes('"college students"') || query.includes('(college AND students)'));
  }
});

test("unknown vocabulary is not invented just to create extra options", () => {
  const options = buildResultQueryOptions({ concepts: [{ id: "a", preferredTerm: "coral", synonyms: [] }] });
  assert.deepEqual(options.map((option) => option.query), ["coral"]);
  assert.deepEqual(buildResultQueryOptions(null), []);
});

test("known title and author remain a single exact lookup", () => {
  const options = buildResultQueryOptions({ knownItem: { title: "The Origins of Totalitarianism", author: "Hannah Arendt" } });
  assert.deepEqual(options.map((option) => option.query), ['"The Origins of Totalitarianism" AND "Hannah Arendt"']);
});

test("results jump links exist only for sections with renderable content", async () => {
  const { resultSectionLinks } = await import("../src/resultDiscovery.js");
  assert.deepEqual(resultSectionLinks({ id: "r1" }), []);
  assert.deepEqual(resultSectionLinks({ id: "r1", showSources: true }), [{ label: "Sources", href: "#r1-sources" }]);
  assert.deepEqual(resultSectionLinks({ id: "r2", plan: { navigationOnly: true, recommendations: [{ name: "Ask ZSR", url: "https://zsr.wfu.edu/ask/" }] } }), [{ label: "ZSR resources", href: "#r2-databases" }]);
  const spec = { concepts: [{ id: "a", preferredTerm: "coral" }] };
  assert.deepEqual(resultSectionLinks({ id: "r3", spec, plan: { recommendations: [{ name: "Missing access URL" }] } }), [{ label: "Search terms", href: "#r3-terms" }]);
});


test("display suggestions recover full vocabulary without altering a reviewed or corrected brief", () => {
  const spec = buildResearchSpec("Sanctions and their impact on authoritarian regimes vs democracies");
  // Older saved briefs can have missing/truncated synonym arrays.
  spec.concepts.forEach((concept) => { concept.synonyms = []; });
  const original = JSON.stringify(spec);
  const options = buildResultQueryOptions(spec);
  assert.ok(options.length >= 7, JSON.stringify(options));
  assert.match(options.find(({ label }) => label === "Widen the vocabulary").query, /trade sanctions/);
  assert.match(options.find(({ label }) => label === "Widen the vocabulary").query, /dictatorships/);
  const focused = options.find(({ label }) => label.toLowerCase() === "broaden: sanctions");
  assert.match(focused.query, /financial sanctions/);
  assert.doesNotMatch(focused.query, /dictatorships/);
  assert.equal(new Set(options.map(({ query }) => query.toLowerCase())).size, options.length);
  assert.equal(JSON.stringify(spec), original);
  assert.deepEqual(resultSearchVocabulary({ concepts: [{ id: "economic-sanctions", preferredTerm: "coral", synonyms: [] }] }), [], "a stale concept ID cannot inject the previous topic");
  assert.deepEqual(resultSearchVocabulary({ concepts: [{ preferredTerm: "sanctions", exactPhrase: true }] }), []);
});

test("single concept queries get useful synonym alternatives while retaining constraints", () => {
  const spec = { concepts: [{ id: "wearables", preferredTerm: "wearables", synonyms: ["wearable technology", "Wearable Technology", " "] }], facets: { geography: "North Carolina" }, methodRequirements: { exclude: ["systematic review"] } };
  const options = buildResultQueryOptions(spec);
  assert.ok(options.length >= 6);
  assert.equal(resultSearchVocabulary(spec)[0].alternatives.filter((term) => term.toLowerCase() === "wearable technology").length, 1);
  for (const { query } of options) {
    assert.match(query, /wearables/);
    for (const facet of researchFacetExpressions(spec)) assert.ok(query.includes(facet), query);
  }
  assert.equal(new Set(options.map(({ query }) => query.toLowerCase())).size, options.length);
  assert.deepEqual(resultSearchVocabulary({ concepts: [{ preferredTerm: "wearables", required: false }] }), []);
  assert.deepEqual(resultSearchVocabulary({ knownItem: { title: "Wearables" }, concepts: [{ preferredTerm: "wearables" }] }), []);
});

test("a shared noun collapses only when the student's original phrase supports it", () => {
  const spec = {
    topic: "What is the U.S. market size for used college textbooks?",
    concepts: ["market size", "used textbooks", "college textbooks"].map(preferredTerm => ({ preferredTerm })),
    facets: { geography: "United States" },
  };
  assert.equal(buildMarketSearchPhrase(spec), "market size used college textbooks United States");
  const [size, used, college] = spec.concepts;
  assert.equal(buildMarketSearchPhrase({ ...spec, concepts: [size, college, used] }), "market size used college textbooks United States");
  assert.equal(buildMarketSearchPhrase({ ...spec, topic: "Compare used textbooks and college textbooks" }), "market size used textbooks college textbooks United States");
});

test("the data handoff keeps numeric age groups after model assistance", () => {
  const spec = buildResearchSpec("How often do U.S. adults aged 18 to 29 use apps for fitness instruction?");
  const assisted = applyAssistedInterpretation(spec, { population: "adults", concepts: [{ preferredTerm: "fitness apps" }] });
  for (const current of [spec, assisted]) {
    assert.equal(current.facets.population, "adults aged 18 to 29");
    assert.match(buildMarketSearchPhrase(current), /adults aged 18 to 29 United States/i);
  }
});

test("switching from consumer reports to studies changes the contract while retaining the search", () => {
  const spec = buildResearchSpec("What drives wearable fitness device adoption among U.S. college students? Published since 2021.", { modeId: "data" });
  const studies = relatedStudiesSpec(spec);
  assert.equal(spec.mode, "data");
  assert.equal(studies.mode, "scholarly");
  assert.equal(studies.sourceContract.id, "scholarly");
  assert.equal(studies.facets.documentType, studies.sourceContract.label);
  assert.equal(studies.facets.geography, "United States");
  assert.equal(studies.facets.population, "college students");
  assert.equal(studies.sourceRequirements.publicationYearFrom, 2021);
  assert.equal(studies.topic, spec.topic);
});

test("related studies expand everyday language without dropping an explicit phrase or confusing adoption with device use", () => {
  const spec = buildResearchSpec("Why do young adults skip sunscreen?");
  const related = relatedStudiesSpec(spec);
  assert.equal(related.searchExpansion, "full-synonyms");
  assert.equal(related.concepts[0].preferredTerm, "skip sunscreen");
  assert.ok(related.concepts[0].synonyms.includes("barriers to sunscreen use"));
  assert.equal(related.facets.population, "young adults");
  const quoted = relatedStudiesSpec({ ...spec, concepts: [{ ...spec.concepts[0], exactPhrase: true }] });
  assert.deepEqual(quoted.concepts[0].synonyms, []);
  const wearable = relatedStudiesSpec(buildResearchSpec("What drives wearable fitness device adoption among U.S. college students?"));
  assert.ok(wearable.concepts[0].synonyms.includes("fitness tracker acceptance"));
  assert.ok(!wearable.concepts[0].synonyms.includes("fitness tracker use"));
});

import { resultDatabaseRecommendations } from "../src/resultDiscovery.js";

test("report handoff preserves the year, and the supplementary route respects peer review", () => {
  const market = buildResearchSpec("Show reports on the U.S. online used-textbook market in 2024");
  assert.match(buildMarketSearchPhrase(market), /United States in 2024/);
  const researchSpec = buildResearchSpec("Why do young adults skip sunscreen?");
  assert.ok(resultDatabaseRecommendations({ researchSpec }).some(item => item.id === "mintel"));
  assert.deepEqual(resultDatabaseRecommendations({ researchSpec: { ...researchSpec, sourceRequirements: { peerReviewed: true } } }), []);
});
