import { extractDoiIdentifier } from "../config/sourceIdentifiers.js";
/**
 * Live lookup against ZSR's Primo discovery (the same index behind
 * "Start your search @ ZSR"). Returns a small set of REAL results — titles,
 * authors, type, link to the ZSR record. No fabrication: every item comes
 * straight from the library's catalog. We never fetch or summarize full text;
 * this is bibliographic metadata + a link, exactly like the catalog shows.
 *
 * Fails safe: any error / timeout returns [] so the core plan still works.
 * Disable with PRIMO_LIVE=off.
 */
import { DEFAULT_MODE_ID, LIBRARY_LINKS, getSearchMode } from "../config/libraryLinks.js";
import { SOURCE_KINDS } from "../config/resourceCapabilities.js";
import { sourceKeywordFallback, withoutNegatedClauses } from "../config/searchQueries.js";
import { assessSourceRequirements } from "../src/sourceAssessment.js";
import { assessSourceRelevance, hasExactKnownItem, rankSourceResults } from "./sourceRelevance.js";
import { uniqueSourceResults } from "../src/sourceDedup.js";
import { fetchDiscoveryJson, discoveryAbort, discoveryResponseDetails, reportDiscoveryOutcome, reportDiscoveryHttpError, reportDiscoveryError } from "./discoveryOutcome.js";

const ENABLED = (process.env.PRIMO_LIVE || "on").toLowerCase() !== "off";
const HOST = process.env.PRIMO_HOST || "https://wfu.primo.exlibrisgroup.com";
const CROSSREF_HOST = process.env.CROSSREF_HOST || "https://api.crossref.org";
const INST = process.env.PRIMO_INST || "01WAKE_INST";
const VID = process.env.PRIMO_VID || "01WAKE_INST:ZSR";
const SCOPE = process.env.PRIMO_SCOPE || "ZSR";
const ARTICLE_RE = /\b(article|articles|journal article|peer[-\s]?reviewed|scholarly|evidence|studies|research studies|impact|effects?|relationship|association)\b/i;
const STOPWORDS = new Set([
  "and", "the", "for", "with", "from", "into", "that", "this", "your", "only",
  "when", "where", "what", "which", "using", "about", "related", "sources",
  "source", "results", "result",
]);
const WEAK_TOPIC_TOKENS = new Set(["impact", "effect", "effects", "ment", "health"]);
const AI_CONCEPT_RE = /\b(ai|artificial intelligence|generative ai|chatgpt|large language models?|llms?)\b/i;
const OFFLOADING_CONCEPT_RE = /\b(cognitive offload(?:ing)?|offload(?:ing)?|cognitive load|external memory|distributed cognition|human-ai interaction)\b/i;
const BIODIVERSITY_CONCEPT_RE = /\b(biodiversity|biological diversity|species diversity|ecosystem diversity|species richness)\b/i;
const CLIMATE_CONCEPT_RE = /\b(climate change|climate resilience|climate adaptation|climate impacts?|climate mitigation|climate regulation|global warming|carbon sequestration)\b/i;

function clean(s) {
  return String(s || "")
    .replace(/\$\$.*$/s, "") // strip Primo control markup ($$Q…, $$D…)
    .replace(/\s*[:;/]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeNewswireRecord(result) {
  return /^data on .+ detailed by researchers/i.test(String(result.title || ""));
}

function values(value, limit = 6) {
  const out = [];
  const visit = (item) => {
    if (out.length >= limit || item == null) return;
    if (Array.isArray(item)) {
      for (const next of item) visit(next);
      return;
    }
    if (typeof item === "object") {
      for (const next of Object.values(item)) visit(next);
      return;
    }
    const parts = clean(item).split(/\s*;\s*/).filter(Boolean);
    for (const cleaned of parts) {
      if (out.length >= limit) return;
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    }
  };
  visit(value);
  return out;
}

const NON_PERSON_AUTHOR_RE = /\b(?:agenc|associat|centre|center|cnrs|council|depart|ecosyst|facult|foundat|funding|hospital|inrae|institut|laborat|ministry|national|nerc|program|project|recherche|research|school|supported|survey|team|unit|universit)/iu;

function boundedText(value, maxLength = 110) {
  const text = clean(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
}

function decodeTextEntities(value) {
  const named = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (named[key] != null) return named[key];
    const codePoint = key.startsWith("#x")
      ? Number.parseInt(key.slice(2), 16)
      : Number.parseInt(key.slice(1), 10);
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
    return String.fromCodePoint(codePoint);
  });
}

function providerText(value) {
  let text = firstValue(value);
  if (!text) return "";
  const primoValues = [...text.matchAll(/\$\$V([^$]+)/g)].map((match) => match[1]);
  if (primoValues.length) text = primoValues.join(" ");
  return decodeTextEntities(text)
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*(?:abstract|summary)\s*[:.\-]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function abstractExcerpt(value, maxLength = 360) {
  const text = providerText(value);
  if (!text) return "";
  const sentences = typeof Intl?.Segmenter === "function"
    ? [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)]
        .map((segment) => segment.segment.trim())
        .filter(Boolean)
    : text.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((sentence) => sentence.trim()).filter(Boolean) || [text];
  const selected = sentences.slice(0, 2).join(" ") || text;
  if (selected.length > maxLength) {
    const slice = selected.slice(0, maxLength - 3);
    const lastSpace = slice.lastIndexOf(" ");
    const clipped = lastSpace > maxLength * 0.65 ? slice.slice(0, lastSpace) : slice;
    return `${clipped.trimEnd()}...`;
  }
  return selected.length < text.length ? `${selected} ...` : selected;
}

function looksLikePersonName(value) {
  const author = clean(value);
  if (!author || author.length > 80 || /\d|https?:|[()[\]{}:]/i.test(author)) return false;
  if (NON_PERSON_AUTHOR_RE.test(author)) return false;
  const words = author
    .replace(/,/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2 || words.length > 6) return false;
  return words.every((word) => /^[\p{L}][\p{L}.'’\-]*$/u.test(word));
}

function authorMetadata(structured, display) {
  const candidates = values(structured, 30);
  const fallbackCandidates = values(display, 30);
  const structuredAuthors = candidates.filter(looksLikePersonName);
  const likelyAuthors = structuredAuthors.length
    ? structuredAuthors
    : fallbackCandidates.filter(looksLikePersonName);
  const seen = new Set();
  const authors = likelyAuthors.filter((author) => {
    const key = author.toLowerCase().replace(/[^\p{L}]+/gu, " ").trim().split(/\s+/).sort().join(" ");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (!authors.length) {
    const fallback = boundedText(firstValue(structured) || fallbackCandidates[0] || firstValue(display), 80);
    return { summary: fallback, detail: "", authors: fallback ? [fallback] : [] };
  }

  const visible = authors.slice(0, 2).join("; ");
  const summary = boundedText(`${visible}${authors.length > 2 ? " et al." : ""}`, 110);
  const detailed = authors.slice(0, 6).join("; ");
  const detail = authors.length > 2
    ? `Authors: ${detailed}${authors.length > 6 ? "; et al." : ""}`
    : "";
  return { summary, detail, authors };
}

function resultDescription({ title, type, date, subjects }) {
  const topicText = subjects.length
    ? ` Metadata highlights ${subjects.slice(0, 3).join(", ")}.`
    : "";
  const dateText = date ? ` Published/created ${date}.` : "";
  return `Potential ZSR discovery lead for this search.${topicText}${dateText} Open the record to confirm relevance, access, peer-review status, and citation details.`;
}

function firstValue(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstValue(item);
      if (found) return found;
    }
    return "";
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      const found = firstValue(item);
      if (found) return found;
    }
    return "";
  }
  return String(value || "").trim();
}

function imageUrl(raw, host = HOST) {
  const value = firstValue(raw);
  if (!value) return null;
  const primoUrl = value.match(/\$\$U([^$]+)/)?.[1] || value;
  if (/^https?:\/\//i.test(primoUrl)) return primoUrl;
  if (primoUrl.startsWith("//")) return `https:${primoUrl}`;
  if (primoUrl.startsWith("/") && host) return `${host}${primoUrl}`;
  return null;
}

function thumbnailFromDoc(d, host = HOST) {
  return (
    imageUrl(d.thumbnail, host) ||
    imageUrl(d.pnx?.links?.thumbnail, host) ||
    imageUrl(d.pnx?.display?.thumbnail, host) ||
    imageUrl(d.delivery?.thumbnail, host)
  );
}

function articleIntent(query, modeId = DEFAULT_MODE_ID) {
  if (modeId === "books" || modeId === "primary") return false;
  if (["scholarly", "news", "data", "legal-policy"].includes(modeId)) return true;
  const text = String(query || "");
  return ARTICLE_RE.test(text) && !/\b(books?|ebooks?|e-books?)\b/i.test(text);
}

const DISCOVERY_PROFILES = Object.freeze({
  scholarly: {
    tab: "Articles",
    scope: "CentralIndex",
    newspapers: false,
    sourceKind: SOURCE_KINDS.SCHOLARLY_ARTICLE,
    crossrefFallback: true,
  },
  books: {
    tab: "LibraryCatalog",
    scope: SCOPE,
    newspapers: false,
    sourceKind: SOURCE_KINDS.CATALOG_RECORD,
    crossrefFallback: false,
  },
  news: {
    tab: "Articles",
    scope: "CentralIndex",
    newspapers: true,
    sourceKind: SOURCE_KINDS.NEWS,
    crossrefFallback: false,
  },
  data: {
    tab: "Articles",
    scope: "CentralIndex",
    newspapers: false,
    sourceKind: SOURCE_KINDS.DATASET,
    crossrefFallback: false,
  },
  primary: {
    tab: "LibraryCatalog",
    scope: SCOPE,
    newspapers: false,
    sourceKind: SOURCE_KINDS.PRIMARY_SOURCE,
    crossrefFallback: false,
  },
  "legal-policy": {
    tab: "Articles",
    scope: "CentralIndex",
    newspapers: false,
    sourceKind: SOURCE_KINDS.LEGAL_SECONDARY,
    crossrefFallback: false,
  },
});

function discoveryProfile(modeId, query) {
  const selected = DISCOVERY_PROFILES[modeId];
  if (selected) return selected;
  return articleIntent(query, modeId)
    ? DISCOVERY_PROFILES.scholarly
    : DISCOVERY_PROFILES.books;
}

function resultModeText(result) {
  return [
    result.title,
    result.type,
    result.subjects?.join(" "),
    result.abstractExcerpt,
  ].filter(Boolean).join(" ");
}

function inferredSourceKind(result, modeId) {
  const type = String(result.type || "").toLowerCase();
  if (/newspaper|news article|newswire|magazine|trade publication|press release/.test(type)) return SOURCE_KINDS.NEWS;
  // Document type is not the topic or method discussed in an abstract. In
  // particular, statistics, interviews and emotion regulation describe many
  // ordinary journal articles; they must not reclassify those records.
  const genre = type.replace(/[-_]+/g, " ").trim();
  if (/^(?:market|industry|sector|consumer) (?:research |analysis )?reports?$/.test(genre)
    || (/^reports?$/.test(genre) && /\b(?:market|industry|sector) (?:research |analysis )?reports?\b/i.test(result.title || ""))) {
    return SOURCE_KINDS.MARKET_REPORT;
  }
  if (/dataset|data set|statistics|survey data|numeric data/.test(type)) return SOURCE_KINDS.DATASET;
  if (/case law|court decision|statute|legislation|regulation|legal document|law review/.test(type)) {
    return /case law|court decision|statute|legislation|regulation|legal document/.test(type)
      ? SOURCE_KINDS.LEGAL_PRIMARY
      : SOURCE_KINDS.LEGAL_SECONDARY;
  }
  if (/archiv|manuscript|correspondence|letters?\b|diar(?:y|ies)|oral histor|photograph|personal papers|primary source|government document|speech|interview/.test(type)) {
    return SOURCE_KINDS.PRIMARY_SOURCE;
  }
  if (/book chapter|chapter/.test(type)) return SOURCE_KINDS.BOOK_CHAPTER;
  if (/book|ebook|e-book|reference entry|encyclopedia/.test(type)) return SOURCE_KINDS.BOOK;
  if (/article|journal|review/.test(type)) return SOURCE_KINDS.SCHOLARLY_ARTICLE;
  // Generic media types sometimes omit the bibliographic genre. Only use
  // explicit recording/transcript wording in the title, never abstract topics.
  if (/^(?:other|unknown|video|audio|sound recording|recording)?$/.test(type)
      && /\b(?:video oral history with|audio interview(?: and transcript)?|interview transcript)\b/i.test(String(result.title || ""))) {
    return SOURCE_KINDS.PRIMARY_SOURCE;
  }
  if (modeId === "books") return SOURCE_KINDS.CATALOG_RECORD;
  return "unknown";
}

function resultMatchesMode(result, modeId) {
  const kind = result.sourceKind || inferredSourceKind(result, modeId);
  if (modeId === "scholarly") return [SOURCE_KINDS.SCHOLARLY_ARTICLE, SOURCE_KINDS.BOOK_CHAPTER].includes(kind);
  if (modeId === "books") return [SOURCE_KINDS.BOOK, SOURCE_KINDS.BOOK_CHAPTER, SOURCE_KINDS.CATALOG_RECORD].includes(kind);
  if (modeId === "news") return kind === SOURCE_KINDS.NEWS;
  if (modeId === "data") return [SOURCE_KINDS.DATASET, SOURCE_KINDS.STATISTICS, SOURCE_KINDS.MARKET_REPORT].includes(kind);
  if (modeId === "primary") return [SOURCE_KINDS.PRIMARY_SOURCE, SOURCE_KINDS.ARCHIVAL, SOURCE_KINDS.LEGAL_PRIMARY].includes(kind);
  if (modeId === "legal-policy") return [SOURCE_KINDS.LEGAL_PRIMARY, SOURCE_KINDS.LEGAL_SECONDARY].includes(kind);
  return true;
}

function normalizeCatalogQuery(query, spec) {
  // The compiler already removed request prose. A second cleanup would
  // corrupt required terms such as "on-campus housing" and quoted titles.
  if (spec?.knownItem?.title || spec?.concepts?.length) return clean(query);
  return clean(query)
    .replace(/\b(can you|could you|please|find|provide|show|get|give me|list|recommend)\b/gi, " ")
    .replace(/\b(how|why|whether|ways?|affects?|influences?|impacts?)\b/gi, " ")
    .replace(/\b(peer[-\s]?reviewed|scholarly|academic)\b/gi, " ")
    .replace(/\b(journal\s+)?articles?\b/gi, " ")
    .replace(/\b(sources?|results?|on|about|for|related to)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenRoot(token) {
  return token
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(ing|tion|sion|ment|ness|ity|ies|ed|al|s)$/i, "")
    .slice(0, 10);
}

function queryTokens(query) {
  return clean(query)
    .toLowerCase()
    .split(/\s+/)
    .map(tokenRoot)
    .filter((token) => (token.length >= 4 || token === "ai") && !STOPWORDS.has(token));
}

function tokenAppears(text, token) {
  const haystack = String(text || "").toLowerCase();
  if (token === "ai") return AI_CONCEPT_RE.test(haystack);
  return haystack.includes(token);
}

function relevanceScore(text, tokens) {
  return tokens.reduce((score, token) => (tokenAppears(text, token) ? score + 1 : score), 0);
}

function matchedStrongTokens(text, tokens) {
  return tokens.filter((token) => !WEAK_TOPIC_TOKENS.has(token) && tokenAppears(text, token));
}

function conceptRequirements(query) {
  const requirements = [];
  if (AI_CONCEPT_RE.test(query)) requirements.push(AI_CONCEPT_RE);
  if (/\b(cognitive offload(?:ing)?|offload(?:ing)?)\b/i.test(query)) requirements.push(OFFLOADING_CONCEPT_RE);
  if (BIODIVERSITY_CONCEPT_RE.test(query) && CLIMATE_CONCEPT_RE.test(query)) {
    requirements.push(BIODIVERSITY_CONCEPT_RE, CLIMATE_CONCEPT_RE);
  }
  return requirements;
}

function passesConceptRequirements(text, requirements) {
  return requirements.every((requirement) => requirement.test(text));
}

function isRelevantResult(result, tokens) {
  if (result.requiredConceptMatch === false) return false;
  if (!tokens.length) return true;
  if (tokens.length === 1) return result.relevance > 0;
  if (tokens.length === 2) return result.relevance >= 2;
  if (tokens.length === 3) {
    return result.relevance >= 2 && (result.titleStrongRelevance >= 1 || result.strongRelevance >= 3);
  }
  const strongQueryTokenCount = tokens.filter((token) => !WEAK_TOPIC_TOKENS.has(token)).length;
  if (!strongQueryTokenCount) return result.relevance >= 2;
  return (
    result.relevance >= 2 &&
    (result.titleStrongRelevance >= Math.min(2, strongQueryTokenCount) || result.strongRelevance >= Math.min(3, strongQueryTokenCount))
  );
}

function resultScore(result, wantsArticles) {
  const type = String(result.type || "").toLowerCase();
  let score = 0;
  score += result.relevance * 20;
  score += result.titleRelevance * 14;
  score += result.strongRelevance * 10;
  score += result.titleStrongRelevance * 20;
  if (wantsArticles && /article/.test(type)) score += 30;
  if (/journal article|article/.test(type)) score += 12;
  if (/book|ebook|e-book/.test(type)) score += 4;
  if (result.cover) score += 1;
  return score;
}

function identifierText(value) {
  if (Array.isArray(value)) return value.map(identifierText).filter(Boolean).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(identifierText).filter(Boolean).join(" ");
  return String(value || "");
}

function doiIdentifier(value) { return extractDoiIdentifier(identifierText(value)); }

function pmidIdentifier(value) {
  const text = identifierText(value);
  const labeled = text.match(/(?:\$\$C)?(?:PMID|PUBMED(?:ID)?)\s*(?:\$\$V|[:#])?\s*(\d{4,9})/i);
  if (labeled) return labeled[1];
  const direct = clean(firstValue(value));
  return /^\d{4,9}$/.test(direct) ? direct : "";
}

function citationPages(addata = {}) {
  const direct = clean(firstValue(addata.pages));
  if (direct) return direct;
  const start = clean(firstValue(addata.spage));
  const end = clean(firstValue(addata.epage));
  return [start, end].filter(Boolean).join(start && end ? "-" : "");
}

function physicalFulfillment(doc, recordUrl, modeId) {
  if (modeId !== "books") return null;
  const best = doc?.delivery?.bestlocation || doc?.delivery?.holding?.[0] || null;
  const status = clean(best?.availabilityStatus).toLowerCase();
  const statusLabel = status === "available"
    ? "Available when checked"
    : status === "unavailable"
      ? "Unavailable when checked"
      : status === "check_holdings"
        ? "Check holdings"
        : "Check location and availability";
  const location = [clean(best?.mainLocation), clean(best?.subLocation)]
    .filter(Boolean)
    .filter((value, index, items) => items.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index)
    .join(" · ");
  const callNumber = clean(best?.callNumber);
  return {
    status: status || "unknown",
    statusLabel,
    location,
    callNumber,
    availabilityChecked: Boolean(status),
    checkedAt: status ? new Date().toISOString() : "",
    recordUrl,
    requestUrl: LIBRARY_LINKS.zsrDelivers,
    actionLabel: location || callNumber ? "Open record for current availability" : "Check location and availability",
    requestLabel: "Request through ZSR Delivers",
  };
}

export function normalizePrimoDocs(
  data,
  {
    query,
    limit = 10,
    modeId = DEFAULT_MODE_ID,
    recordHost = HOST,
    vid = VID,
    tab: configuredTab,
    scope: configuredScope,
    providerLabel = "ZSR discovery",
    metadataLabel = "ZSR record metadata",
    demoData = false,
    researchSpec = null,
  } = {}
) {
  const mode = getSearchMode(modeId);
  const profile = discoveryProfile(mode.id, query);
  const q = normalizeCatalogQuery(query, researchSpec);
  if (!q) return [];
  const wantsArticles = profile.tab === "Articles";
  const tokens = queryTokens(q);
  const requirements = conceptRequirements(q);
  const tab = configuredTab || profile.tab;
  const scope = configuredScope || profile.scope;
  const results = (data?.docs || data?.results || []).filter((doc) => doc && typeof doc === "object" && !Array.isArray(doc)).map((d) => {
    const disp = d.pnx?.display || {};
    const addata = d.pnx?.addata || {};
    const subjects = values(disp.subject, 8);
    const displayedSubjects = subjects.slice(0, 6);
    const titleText = disp.title?.[0] || d.title || "";
    const authors = authorMetadata(
      [addata.au, addata.addau, d.author],
      [disp.creator, disp.contributor]
    );
    const relevanceText = [
      titleText,
      ...authors.authors,
      ...displayedSubjects,
    ].filter(Boolean).join(" ");
    // Rank against the supplied abstract, not the two-sentence card preview.
    // This remains provider metadata, never full article text or generated prose.
    const fullAbstract = providerText(addata.abstract || disp.abstract || d.abstract);
    const abstractText = fullAbstract.slice(0, 20000);
    const sourceAbstract = abstractExcerpt(abstractText);
    const visibleConceptText = [relevanceText, abstractText].filter(Boolean).join(" ");
    const recordid = d.pnx?.control?.recordid?.[0] || d.recordId || "";
    const context = d.context || "L";
    const record = d.url || (recordHost
      ? recordid
        ? `${recordHost}/discovery/fulldisplay?docid=${encodeURIComponent(recordid)}&context=${context}&vid=${encodeURIComponent(vid)}&tab=${encodeURIComponent(tab)}&search_scope=${encodeURIComponent(scope)}`
        : `${recordHost}/discovery/search?query=any,contains,${encodeURIComponent(q)}&vid=${encodeURIComponent(vid)}&tab=${encodeURIComponent(tab)}&search_scope=${encodeURIComponent(scope)}`
      : "");
    // Print and ebook editions carry different ISBNs; cover services often
    // know only one of them, so keep every ISBN the record supplies.
    const isbns = [...new Set([...values(addata.isbn, 8), ...values(addata.eisbn, 4), ...values(d.isbn, 4)].map((value) => clean(value).replace(/[^0-9Xx]/g, "").toUpperCase()).filter((value) => /^(?:\d{9}[\dX]|\d{13})$/.test(value)))].slice(0, 6);
    const isbn = isbns[0] || clean(firstValue(addata.isbn || d.isbn)).replace(/[^0-9Xx]/g, "");
    const oclc = values(addata.oclcid, 2).map((value) => clean(value).replace(/\D/g, "")).find((value) => value.length >= 5) || "";
    const cover = thumbnailFromDoc(d, recordHost) || (isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false` : null);
    const doi = doiIdentifier(addata.doi || disp.identifier || d.doi);
    const pmid = pmidIdentifier(addata.pmid || addata.pubmedid || addata.pubmed || disp.identifier || d.pmid);
    const fulfillment = demoData ? null : physicalFulfillment(d, record, mode.id);
    const issn = clean(firstValue(addata.issn || d.issn)).replace(/[^0-9Xx-]/g, "");
    const publisher = clean(firstValue(addata.pub || disp.publisher || d.publisher));
    const containerTitle = clean(firstValue(addata.jtitle) || firstValue(addata.btitle) || firstValue(addata.stitle) || firstValue(d.containerTitle));
    const type = clean(disp.type?.[0] || d.type || "");
    const date = clean(firstValue(disp.creationdate) || firstValue(addata.date) || firstValue(addata.risdate) || firstValue(d.date) || firstValue(d.publicationYear));
    const description = demoData
      ? "Ex Libris guest-sandbox demo metadata used to validate the API adapter. This is not a Wake Forest holding or access result."
      : resultDescription({ title: titleText, type, date, subjects });
    return {
      title: clean(titleText) || "(untitled)",
      author: authors.summary,
      authors: authors.authors,
      type,
      date,
      url: record,
      cover,
      doi,
      pmid,
      isbn,
      ...(isbns.length > 1 ? { isbns } : {}),
      ...(oclc ? { oclc } : {}),
      issn,
      containerTitle,
      publisher,
      edition: clean(firstValue(addata.edition || disp.edition || d.edition)),
      volume: clean(firstValue(addata.volume || d.volume)),
      issue: clean(firstValue(addata.issue || d.issue)),
      pages: citationPages({ ...addata, pages: addata.pages || d.pages }),
      fulfillment,
      description,
      abstractText,
      abstractTruncated: fullAbstract.length > abstractText.length,
      abstractExcerpt: sourceAbstract,
      abstractSource: sourceAbstract ? metadataLabel : "",
      detailPoints: [
        demoData ? "Demo data only: do not use this record to infer ZSR holdings, access, or relevance." : "",
        authors.detail,
        displayedSubjects.length ? `Subject terms: ${displayedSubjects.join("; ")}` : "",
        fulfillment?.location ? `Location when checked: ${fulfillment.location}` : "",
        fulfillment?.callNumber ? `Call number: ${fulfillment.callNumber}` : "",
        demoData
          ? "The guest sandbox validates request and response handling only."
          : mode.id === "books"
            ? "Availability can change. Open the ZSR record before visiting the shelf or placing a request."
            : "Access: use the ZSR record to check full text, PDF availability, and database login.",
      ].filter(Boolean),
      sourceProvider: providerLabel,
      peerReviewed: /\bpeer_reviewed\b/i.test(values(d.pnx?.facets?.toplevel, 20).join(" ")) ? true : null,
      accessScope: demoData ? "demo" : "library",
      sourceKind: inferredSourceKind({
        title: clean(titleText),
        type,
        subjects: displayedSubjects,
        abstractExcerpt: sourceAbstract,
      }, mode.id),
      sourceMode: mode.id,
      provenance: {
        provider: providerLabel,
        recordType: type || "unspecified",
        accessVerified: false,
        metadataOnly: true,
        demoData,
      },
      subjects: displayedSubjects,
      relevance: relevanceScore(relevanceText, tokens),
      titleRelevance: relevanceScore(titleText, tokens),
      strongRelevance: matchedStrongTokens(relevanceText, tokens).length,
      titleStrongRelevance: matchedStrongTokens(titleText, tokens).length,
      requiredConceptMatch: passesConceptRequirements(visibleConceptText, requirements),
    };
  });
  const relevantResults = researchSpec?.concepts?.length ? results : tokens.length ? results.filter((result) => isRelevantResult(result, tokens)) : results;
  const modeResults = relevantResults.filter((result) => resultMatchesMode(result, mode.id));
  const articleUsefulResults = mode.id === "scholarly"
    ? modeResults.filter((result) => !/newsletter|newspaper|magazine|trade/i.test(String(result.type || "")))
    : modeResults;
  const displayResults = mode.id === "scholarly" ? articleUsefulResults : modeResults;
  const candidates = uniqueSourceResults(displayResults
    .sort((a, b) => resultScore(b, wantsArticles) - resultScore(a, wantsArticles))
    .filter((result) => !looksLikeNewswireRecord(result))
    .map((result) => ({ ...result, sourceAssessment: assessSourceRequirements(result, researchSpec || { mode: mode.id }), matchExplanation: assessSourceRelevance(result, researchSpec) }))
    .filter((result) => result.sourceAssessment.status !== "mismatch" && result.matchExplanation.status !== "mismatch"))
    .map(({ relevance, titleRelevance, strongRelevance, titleStrongRelevance, requiredConceptMatch, ...result }) => result);
  return researchSpec?.concepts?.length ? rankSourceResults(candidates, researchSpec, limit) : candidates.slice(0, limit);
}

const PRIMO_CACHE_TTL_MS = Number(process.env.PRIMO_CACHE_TTL_MS) || 10 * 60_000;
const PRIMO_CACHE_LIMIT = 150;
const primoCache = new Map();
// Entries remember the fetch implementation that produced them, so a swapped
// fetch (tests, instrumentation) never reads another implementation's data.
function primoCacheGet(url) {
  const entry = primoCache.get(url);
  if (!entry || entry.fetchRef !== globalThis.fetch) return null;
  if (entry.expiresAt < Date.now()) { primoCache.delete(url); return null; }
  return entry.value;
}
function primoCacheSet(url, value) {
  primoCache.set(url, { value, fetchRef: globalThis.fetch, expiresAt: Date.now() + PRIMO_CACHE_TTL_MS });
  if (primoCache.size > PRIMO_CACHE_LIMIT) primoCache.delete(primoCache.keys().next().value);
}
export function clearPrimoCache() { primoCache.clear(); }

export async function searchPrimo(query, limit = 10, modeId = DEFAULT_MODE_ID, suppliedOptions = {}) {
  const options = { ...suppliedOptions, discoveryQuery: clean(query) };
  const mode = getSearchMode(modeId);
  const profile = discoveryProfile(mode.id, query);
  const q = normalizeCatalogQuery(query, options.researchSpec);
  if (!ENABLED || !q) {
    reportDiscoveryOutcome(options, "Primo public", !ENABLED ? "disabled" : "not_requested");
    return [];
  }
  const wantsArticles = profile.tab === "Articles";
  const requestLimit = Math.min(80, wantsArticles ? Math.max(limit * 4, 30) : Math.max(limit * 3, 24));
  const tab = profile.tab;
  const scope = profile.scope;
  const includeDelivery = mode.id === "books";

  const params = new URLSearchParams({
    acTriggered: "false",
    blendFacetsSeparately: "false",
    disableCache: "false",
    getMore: "0",
    inst: INST,
    lang: "en",
    limit: String(requestLimit),
    mode: "basic",
    newspapersActive: String(profile.newspapers),
    newspapersSearch: String(profile.newspapers),
    offset: "0",
    pcAvailability: String(includeDelivery),
    q: `any,contains,${q}`,
    qExclude: "",
    qInclude: "",
    rapido: "false",
    refEntryActive: "false",
    rtaLinks: "true",
    scope,
    skipDelivery: includeDelivery ? "N" : "Y",
    sort: "rank",
    tab,
    vid: VID,
  });
  const url = `${HOST}/primaws/rest/pub/pnxs?${params}`;

  const request = discoveryAbort(options, options.timeoutMs || 6000);
  try {
    // Identical catalog requests within a few minutes (reruns, expanded-term
    // searches, follow-ups) reuse the provider response instead of re-fetching.
    options.lookupProvider = "Primo public";
    options.lookupQuery = q;
    const cached = primoCacheGet(url);
    const { response: res, data } = cached || await fetchDiscoveryJson(url, {
      headers: { Accept: "application/json" },
      signal: request.signal,
    }, { ...options, signal: request.signal, timeoutMs: options.timeoutMs || 6000, onRetry: (retry) => reportDiscoveryOutcome(options, "Primo public", "retrying", retry) });
    if (!res.ok) {
      reportDiscoveryHttpError(options, "Primo public", res.status);
      return [];
    }
    if (!cached && Array.isArray(data?.docs || data?.results)) primoCacheSet(url, { response: { ok: true, status: 200 }, data });
    const records = data?.docs || data?.results;
    if (!Array.isArray(records)) {
      reportDiscoveryOutcome(options, "Primo public", "error", { errorCode: "INVALID_PROVIDER_RESPONSE" });
      return [];
    }
    const results = normalizePrimoDocs(data, {
      query: q,
      limit,
      modeId: mode.id,
      recordHost: HOST,
      vid: VID,
      tab,
      scope,
      researchSpec: options.researchSpec,
    });
    reportDiscoveryOutcome(options, "Primo public", results.length ? "success" : "empty", {
      ...discoveryResponseDetails(records.length, results.length), ...(cached ? { cached: true } : {}),
    });
    return results;
  } catch (error) {
    reportDiscoveryError(options, "Primo public", error, request.timedOut);
    return []; // network error / timeout / abort → degrade gracefully
  } finally {
    request.cleanup();
  }
}

function crossrefQuery(query) {
  return clean(withoutNegatedClauses(query))
    .replace(/\b(?:AND|OR|NOT)\b/gi, " ")
    .replace(/[()"“”]/g, " ")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function crossrefAuthors(authors = []) {
  const names = authors
    .map((author) => [author.given, author.family].filter(Boolean).join(" ").trim())
    .filter(Boolean);
  return authorMetadata(names, []);
}

function crossrefDate(item) {
  const parts = item?.published?.["date-parts"]?.[0] || item?.issued?.["date-parts"]?.[0] || [];
  return parts.filter(Boolean).join("-");
}

export async function searchCrossref(query, limit = 10, modeId = DEFAULT_MODE_ID, suppliedOptions = {}) {
  const options = { ...suppliedOptions, discoveryQuery: clean(query) };
  const knownItem = options.researchSpec?.knownItem;
  const q = knownItem?.title ? clean(knownItem.title) : crossrefQuery(query);
  if (!q) { reportDiscoveryOutcome(options, "Crossref", "not_requested"); return []; }
  const mode = getSearchMode(modeId);
  if (mode.id !== "scholarly") { reportDiscoveryOutcome(options, "Crossref", "unsupported"); return []; }
  const params = new URLSearchParams({
    "query.title": q,
    rows: String(Math.min(30, Math.max(limit * 3, 15))),
    select: "DOI,title,author,published,issued,type,URL,container-title,abstract,volume,issue,page,publisher,ISBN,ISSN",
  });
  if (knownItem?.author) params.set("query.author", clean(knownItem.author));
  const filters = ["type:journal-article"];
  const requirements = options.researchSpec?.sourceRequirements || {};
  if (Number.isInteger(requirements.publicationYearFrom)) filters.push(`from-pub-date:${requirements.publicationYearFrom}-01-01`);
  if (Number.isInteger(requirements.publicationYearTo)) filters.push(`until-pub-date:${requirements.publicationYearTo}-12-31`);
  params.set("filter", filters.join(","));

  const request = discoveryAbort(options, options.timeoutMs || 6000);
  try {
    const suppliedDoi = knownItem?.doi ? doiIdentifier(knownItem.doi) : "";
    options.lookupProvider = "Crossref";
    options.lookupQuery = suppliedDoi || q;
    const { response: res, data } = await fetchDiscoveryJson(suppliedDoi ? `${CROSSREF_HOST}/works/${encodeURIComponent(suppliedDoi)}` : `${CROSSREF_HOST}/works?${params}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ZSR-Research-Navigator/1.0 (mailto:askzsr@wfu.edu)",
      },
      signal: request.signal,
    }, { ...options, signal: request.signal, timeoutMs: options.timeoutMs || 6000, onRetry: (retry) => reportDiscoveryOutcome(options, "Crossref", "retrying", retry) });
    if (!res.ok) { reportDiscoveryHttpError(options, "Crossref", res.status); return []; }
    const records = suppliedDoi && data?.message && !Array.isArray(data.message) && data.message.DOI
      ? [data.message] : data?.message?.items;
    if (!Array.isArray(records)) {
      reportDiscoveryOutcome(options, "Crossref", "error", { errorCode: "INVALID_PROVIDER_RESPONSE" });
      return [];
    }
    const tokens = queryTokens(q);
    const minimumMatches = tokens.length <= 1 ? 1 : 2;
    const rows = records
      .map((item) => {
        const title = clean(item?.title?.[0]);
        const container = clean(item?.["container-title"]?.[0]);
        const doi = doiIdentifier(item?.DOI);
        const authors = crossrefAuthors(item?.author);
        const fullAbstract = providerText(item?.abstract);
        const abstractText = fullAbstract.slice(0, 20000);
        const sourceAbstract = abstractExcerpt(abstractText);
        const searchable = [title, container, abstractText].filter(Boolean).join(" ");
        return {
          title,
          author: authors.summary,
          authors: authors.authors,
          type: clean(item?.type || "scholarly work").replace(/-/g, " "),
          date: crossrefDate(item),
          url: doi ? `https://doi.org/${doi}` : clean(item?.URL),
          cover: null,
          doi,
          pmid: "",
          isbn: clean(firstValue(item?.ISBN)),
          issn: clean(firstValue(item?.ISSN)),
          containerTitle: container,
          publisher: clean(item?.publisher),
          edition: "",
          volume: clean(item?.volume),
          issue: clean(item?.issue),
          pages: clean(item?.page),
          fulfillment: null,
          description: `Bibliographic metadata from Crossref${container ? ` for a work in ${container}` : ""}. Search the exact title in ZSR to confirm access and fit.`,
          abstractText,
          abstractTruncated: fullAbstract.length > abstractText.length,
          abstractExcerpt: sourceAbstract,
          abstractSource: sourceAbstract ? "Crossref record metadata" : "",
          detailPoints: [
            authors.detail,
            container ? `Publication: ${container}` : "",
            "Availability is not verified. Use the DOI, exact title, or ZSR search link to check access.",
          ].filter(Boolean),
          sourceProvider: "Crossref scholarly metadata",
          peerReviewed: null,
          accessScope: "library",
          sourceKind: SOURCE_KINDS.SCHOLARLY_ARTICLE,
          sourceMode: mode.id,
          provenance: {
            provider: "Crossref",
            recordType: clean(item?.type || "journal article").replace(/-/g, " "),
            accessVerified: false,
            metadataOnly: true,
          },
          relevance: relevanceScore(searchable, tokens),
          titleRelevance: relevanceScore(title, tokens),
          requiredConceptMatch: passesConceptRequirements(searchable, conceptRequirements(q)),
        };
      })
      .filter((item) => item.title && item.url && (options.researchSpec?.concepts?.length || (item.requiredConceptMatch && item.relevance >= minimumMatches)))
      .map((result) => ({ ...result, sourceAssessment: assessSourceRequirements(result, options.researchSpec || { mode: mode.id }), matchExplanation: assessSourceRelevance(result, options.researchSpec) }))
      .filter((result) => result.sourceAssessment.status !== "mismatch" && result.matchExplanation.status !== "mismatch")
      .sort((a, b) => b.titleRelevance - a.titleRelevance || b.relevance - a.relevance);

    const results = rankSourceResults(rows, options.researchSpec || { mode: mode.id }, limit)
      .map(({ relevance, titleRelevance, requiredConceptMatch, ...item }) => item);
    reportDiscoveryOutcome(options, "Crossref", results.length ? "success" : "empty", discoveryResponseDetails(records.length, results.length));
    return results;
  } catch (error) {
    reportDiscoveryError(options, "Crossref", error, request.timedOut);
    return [];
  } finally {
    request.cleanup();
  }
}

const VARIANT_GRACE_MS = Number(process.env.PRIMO_VARIANT_GRACE_MS) || 1200;

/**
 * Resolve the first promise, then wait for the rest only as long as
 * graceFor(firstResult) allows. Late results are dropped, not awaited.
 */
export async function settleWithGrace(promises, graceFor) {
  const results = promises.map(() => null);
  const tracked = promises.map((promise, index) => Promise.resolve(promise).then((value) => { results[index] = value; }, () => { results[index] = []; }));
  if (!tracked.length) return [];
  await tracked[0];
  const grace = graceFor(results[0] || []);
  const all = Promise.all(tracked);
  await (Number.isFinite(grace) ? Promise.race([all, new Promise((resolve) => setTimeout(resolve, Math.max(0, grace)))]) : all);
  return results.map((value) => value || []);
}

function mergeSourceResults(groups, limit, researchSpec) {
  return rankSourceResults(groups.flatMap((group) => group || []), researchSpec, limit);
}

export async function searchSourceCandidates(queries, limit = 10, modeId = DEFAULT_MODE_ID, options = {}) {
  const queryList = [...new Set((queries || []).map((query) => clean(query)).filter(Boolean))].slice(0, 5);
  if (!queryList.length) return [];

  const candidateLimit = Math.min(24, Math.max(12, limit * 2));
  const deadline = Date.now() + Math.min(12000, Math.max(500, Number(options.discoveryBudgetMs) || 8000));
  const attempts = [];
  const attemptOptions = () => ({ ...options, timeoutMs: Math.min(options.timeoutMs || 6000, Math.max(1, deadline - Date.now())), onOutcome: (outcome) => {
    attempts.push(outcome);
    options.onOutcome?.(outcome);
  } });
  // Always compare alternatives: the first query's five records are not necessarily the best five.
  // But when the main query already filled the list, a slow variant (often a
  // timeout and retry) should not hold every result back; wait briefly only.
  const zsrGroups = await settleWithGrace(queryList.slice(0, 3).map((query) => searchPrimo(query, candidateLimit, modeId, attemptOptions())), (first) => first.length >= limit ? VARIANT_GRACE_MS : Infinity);
  const spec = options.researchSpec || { mode: modeId };
  const zsrResults = mergeSourceResults(zsrGroups, candidateLimit, spec);
  if (options.signal?.aborted) return zsrResults.slice(0, limit);
  const identityUnresolved = spec.knownItem?.title && !hasExactKnownItem(zsrResults, spec);
  if ((!identityUnresolved && zsrResults.length >= limit) || Date.now() >= deadline) return zsrResults.slice(0, limit);

  const profile = discoveryProfile(getSearchMode(modeId).id, queryList[0]);
  // The compiler can supply five equivalent variants. Previously the last two
  // were never searched, even when the first three produced no usable records.
  // Only expand after a completed empty search, not repeated provider failures.
  const remainingQueries = !zsrResults.length && !spec.knownItem?.title && attempts.some((attempt) => attempt.status === "empty")
    ? [...new Set([sourceKeywordFallback(spec), ...queryList.slice(3, 5)])].filter((query) => query && !queryList.slice(0, 3).includes(query)).slice(0, 2) : [];
  const fallbackGroups = await Promise.all([
    ...remainingQueries.map((query) => searchPrimo(query, candidateLimit, modeId, attemptOptions())),
    ...(profile.crossrefFallback ? queryList.slice(0, spec.knownItem?.title ? 1 : 2).map((query) => searchCrossref(query, candidateLimit, modeId, attemptOptions())) : []),
  ]);
  return mergeSourceResults([zsrResults, ...fallbackGroups], limit, spec);
}
