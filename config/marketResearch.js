import { canonicalGeography, normalizeGeographyAbbreviations } from "./geography.js";

const MARKET_SIZE = /\b(?:market (?:size|sizing|growth|share|revenue)|industr(?:y|ies) (?:size|revenue|growth|reports?|analysis)|total addressable market|serviceable (?:available|obtainable|addressable) market)\b/i;
const MARKET_REPORT_LEAD = /^(?:(?:show(?: me)?|find|get|look for)\s+)?(?:(?:industry|market)\s+)?reports?\s+(?:on|about|for)\s+(?:the\s+)?/i;
const COUNT_QUESTION = /^(?:how many|what (?:is|are|was|were) (?:the )?(?:number|count|percentage|rate|proportion) of|(?:the )?(?:number|count|percentage|proportion) of)\b/i;
const CUSTOMER_BEHAVIOR = /\b(?:(?:consumer|customer|shopper) (?:behavio[u]?r|habits?|preferences?|insights?|demand|attitudes?|motivations?|adoption)|purchasing (?:habits?|patterns?|behavio[u]?r|preferences?))\b/i;
const PRODUCT = /\b(?:wearables?|fitness trackers?|fitness (?:tech|technology|apps?)|sunscreen|consumers?|customers?|shoppers?)\b/i;
const BEHAVIOR = /\b(?:adoption|adopt\w*|buy|purchas\w*|preferences?|habits?|skip\w*|usage|motivates? people to|continue using)\b/i;
const STUDY_ABROAD = /\b(?:stud(?:y|ying|ied)|education|travel(?:ed|ing|led|ling)?) abroad\b/i;
const OUTBOUND = /\bunited states\b|\bamerican students?\b/i;

export function marketResearchIntent(text) {
  const topic = normalizeGeographyAbbreviations(text).trim();
  // TAM, SAM and SOM use uppercase to avoid treating ordinary names as metrics.
  if (MARKET_SIZE.test(topic) || /\b(?:TAM|SAM|SOM)\b/.test(topic) || (MARKET_REPORT_LEAD.test(topic) && /\b(?:market|industry)\b/i.test(topic))) return "industry";
  if (CUSTOMER_BEHAVIOR.test(topic)) return "consumer";
  if ((COUNT_QUESTION.test(topic) && /\b(?:students?|people|adults?|children|households?|workers?|consumers?|residents?|customers?|users?)\b/i.test(topic))
    || /\b(?:market statistics|population counts?|population estimates?|education statistics|enrollment figures|participation rates?)\b/i.test(topic)) return "statistics";
  if (PRODUCT.test(topic) && BEHAVIOR.test(topic)) return "consumer";
  return "";
}

export const MARKET_RESOURCES = Object.freeze({
  ibisworld: {
    name: "IBISWorld",
    href: "https://zsr.wfu.edu/databases/purl/6859/",
    rationale: "Start with industry size, revenue, growth, and segments. Check whether the report covers your product category and geography before estimating your addressable market.",
    access: "Wake Forest sign-in may be required.",
  },
  statista: {
    name: "Statista",
    href: "https://zsr.wfu.edu/databases/purl/28989/",
    rationale: "Look for a statistic that measures the group and metric you need. Open the original source to confirm the dates, geography, and definitions.",
    access: "Wake Forest sign-in may be required.",
  },
  mintel: {
    name: "Mintel Reports",
    href: "https://zsr.wfu.edu/databases/purl/28727/",
    rationale: "Look for a consumer report on buying habits, adoption, or barriers. Check the surveyed population, geography, and date before applying findings to your customers.",
    access: "Wake Forest sign-in is required.",
  },
  "open-doors": {
    name: "IIE Open Doors",
    href: "https://opendoorsdata.org/data/us-study-abroad/",
    rationale: "Start with the U.S. study abroad tables. Check the academic year and who is counted, including whether the figures are for study abroad for credit.",
    access: "Public data tables.",
  },
});

export function marketResearchResourceIds(spec) {
  if (spec?.mode !== "data" || spec.knownItem || spec.sourceRequirements?.peerReviewed) return [];
  const { topic } = spec;
  const combined = [topic, ...(spec.concepts || []).map((concept) => concept.preferredTerm)].join(" ");
  const geography = canonicalGeography(spec.facets?.geography);
  switch (marketResearchIntent(topic)) {
    case "industry":
      return CUSTOMER_BEHAVIOR.test(topic) ? ["ibisworld", "statista", "mintel"] : ["ibisworld", "statista"];
    case "statistics":
      return STUDY_ABROAD.test(combined) && (geography ? geography === "United States" : OUTBOUND.test(normalizeGeographyAbbreviations(topic)))
        && !/\binternational students?\b/i.test(topic)
        ? ["open-doors", "statista"]
        : ["statista"];
    case "consumer":
      return geography && !/^(?:United States|United Kingdom|Europe|European Union|North Carolina)$/i.test(geography)
        ? ["statista", "mintel"]
        : ["mintel", "statista"];
    default:
      return [];
  }
}

export function marketResearchRoute(spec) {
  const [id] = marketResearchResourceIds(spec);
  return id ? { kind: marketResearchIntent(spec.topic), id, ...MARKET_RESOURCES[id] } : null;
}

/** Remove the requested deliverable from search keywords, retaining its topic. */
export function marketResearchSubject(value, kind) {
  const topic = normalizeGeographyAbbreviations(value).trim();
  if (kind === "industry") {
    return topic.replace(MARKET_REPORT_LEAD, "").replace(/^(?:(?:what (?:is|are|was|were)|estimate|calculate|find|size)\s+)?(?:the\s+)?(?:United States\s+)?(?:market (?:size|sizing|growth|share|revenue)|industr(?:y|ies) (?:size|revenue|growth|reports?|analysis)|total addressable market|serviceable (?:available|obtainable|addressable) market|TAM|SAM|SOM)\s+(?:of|for|in|on|about)\s+/i, "");
  }
  if (kind === "statistics" && COUNT_QUESTION.test(topic)) {
    return topic.replace(COUNT_QUESTION, "").replace(/\s+(?:(?:in )?each|a|per) year(?=[?.!]*$)/i, "").replace(/\b(?:students?)\s+(?:stud(?:y|ying|ied)|travel(?:ed|ing|led|ling)?)\s+abroad\b/i, "study abroad students");
  }
  if (kind === "consumer") return topic.replace(/^what (?:drives|predicts|influences|affects)\s+/i, "");
  return topic;
}
