const STOPWORDS = new Set(
  (
    "a an and any are as at be been but by can could do does for from had has have how i if in into is it its " +
    "me my no not of on or our should so than that the their them then there these they this those to too us " +
    "was we were what when where which while who why will with would you your"
  ).split(" "),
);

/** Light English suffix stripping, enough to match plurals and verb forms. */
export function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  let w = word;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (/(?:ss|us|is)$/.test(w)) {
    // keep: class, status, analysis
  } else if (/(?:xes|ches|shes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s")) w = w.slice(0, -1);

  if (w.endsWith("ing") && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("ly") && w.length > 4) w = w.slice(0, -2);

  if (/([^aeiouls])\1$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);
  return w;
}

/** Splits text into normalized, stemmed search terms. */
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

/** Counts term frequencies. */
export function termFrequencies(terms: string[]): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const t of terms) tf[t] = (tf[t] ?? 0) + 1;
  return tf;
}

/** Rough LLM token estimate (blend of 4 characters and 1.3 words per token). */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil((trimmed.length / 4 + trimmed.split(/\s+/).length * 1.3) / 2);
}
