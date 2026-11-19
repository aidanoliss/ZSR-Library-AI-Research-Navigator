// A bare uppercase US is a place. Lowercase "us" is normally a pronoun.
const US_ABBREVIATION = /\b(?:US|USA)\b|\b[uU]\.[sS](?:\.[aA])?\.?(?=$|[\s,.;:!?–—-])/g;

export function normalizeGeographyAbbreviations(value) {
  return String(value || "").replace(US_ABBREVIATION, "United States");
}

export function canonicalGeography(value) {
  const place = String(value || "").replace(/\s+/g, " ").trim();
  const normalized = normalizeGeographyAbbreviations(place).replace(/^the\s+/i, "").replace(/[.!?]+$/, "");
  if (/^(?:united states(?: of america)?|us|usa)$/i.test(normalized)) return "United States";
  if (/^(?:united kingdom|uk|u\.k)$/i.test(normalized)) return "United Kingdom";
  return place;
}
