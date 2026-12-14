import { termFrequencies, tokenize } from "./text.ts";

export const FIELDS = ["name", "tags", "intents", "description", "headings", "body"] as const;
export type Field = (typeof FIELDS)[number];

/** Field boosts: a match in the name or tags outweighs one in the body. */
export const FIELD_WEIGHTS: Record<Field, number> = {
  name: 3,
  tags: 2.5,
  intents: 2,
  description: 2,
  headings: 1.5,
  body: 1,
};

export interface FieldStats {
  tf: Record<string, number>;
  length: number;
}

export type IndexedFields = Record<Field, FieldStats>;

export interface CorpusStats {
  documentCount: number;
  averageLengths: Record<Field, number>;
  documentFrequency: Record<string, number>;
}

export function analyzeFields(text: Record<Field, string>): IndexedFields {
  const out = {} as IndexedFields;
  for (const field of FIELDS) {
    const terms = tokenize(text[field]);
    out[field] = { tf: termFrequencies(terms), length: terms.length };
  }
  return out;
}

export function corpusStats(docs: IndexedFields[]): CorpusStats {
  const averageLengths = {} as Record<Field, number>;
  const documentFrequency: Record<string, number> = {};
  for (const field of FIELDS) {
    const total = docs.reduce((n, d) => n + d[field].length, 0);
    averageLengths[field] = docs.length ? total / docs.length : 0;
  }
  for (const doc of docs) {
    const seen = new Set<string>();
    for (const field of FIELDS) for (const term of Object.keys(doc[field].tf)) seen.add(term);
    for (const term of seen) documentFrequency[term] = (documentFrequency[term] ?? 0) + 1;
  }
  return { documentCount: docs.length, averageLengths, documentFrequency };
}

export interface ScoreDetail {
  score: number;
  matched: string[];
}

/**
 * BM25F scoring: per-field term frequencies are length-normalized, weighted and
 * summed before the BM25 saturation function is applied once per query term.
 */
export function scoreDocument(
  queryTerms: string[],
  doc: IndexedFields,
  stats: CorpusStats,
  k1 = 1.2,
  b = 0.75,
): ScoreDetail {
  let score = 0;
  const matched: string[] = [];
  for (const term of new Set(queryTerms)) {
    let weightedTf = 0;
    for (const field of FIELDS) {
      const tf = doc[field].tf[term] ?? 0;
      if (!tf) continue;
      const avg = stats.averageLengths[field] || 1;
      const norm = 1 - b + (b * doc[field].length) / avg;
      weightedTf += (FIELD_WEIGHTS[field] * tf) / norm;
    }
    if (!weightedTf) continue;
    const df = stats.documentFrequency[term] ?? 0;
    const idf = Math.log(1 + (stats.documentCount - df + 0.5) / (df + 0.5));
    score += (idf * weightedTf * (k1 + 1)) / (weightedTf + k1);
    matched.push(term);
  }
  return { score, matched };
}
