import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, relative, sep } from "node:path";
import {
  analyzeFields,
  type CorpusStats,
  corpusStats,
  type IndexedFields,
  scoreDocument,
} from "./bm25.ts";
import { readSkill } from "./skill.ts";
import { HubError, type Source, SourceStore, sourceRoot } from "./sources.ts";
import { estimateTokens, tokenize } from "./text.ts";

export const INDEX_VERSION = 1;

export interface SkillRecord {
  /** Stable identifier: `<source>/<relative path>`. */
  id: string;
  source: string;
  path: string;
  relativePath: string;
  name: string;
  description: string;
  tags: string[];
  intents: string[];
  tools: string[];
  tokens: number;
  hash: string;
  fields: IndexedFields;
}

export interface SkillIndex {
  version: number;
  generatedAt: string;
  stats: CorpusStats;
  skills: SkillRecord[];
}

export interface SearchOptions {
  tags?: string[];
  source?: string;
  limit?: number;
  /** Drop results scoring below this fraction of the best score (0 to 1). */
  minRelativeScore?: number;
}

export interface SearchResult {
  id: string;
  name: string;
  description: string;
  source: string;
  path: string;
  tags: string[];
  tools: string[];
  tokens: number;
  score: number;
  matched: string[];
}

const SKILL_EXTENSIONS = new Set([".md", ".markdown", ".yaml", ".yml"]);
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "vendor", "coverage"]);
const SKIPPED_FILES = new Set([
  "readme.md",
  "changelog.md",
  "license.md",
  "contributing.md",
  "code_of_conduct.md",
]);

export function defaultHome(): string {
  return process.env.OWL_SKILL_HUB_HOME ?? join(homedir(), ".owl-skill-hub");
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) walk(full, out);
    } else if (
      entry.isFile() &&
      SKILL_EXTENSIONS.has(extname(entry.name).toLowerCase()) &&
      !SKIPPED_FILES.has(entry.name.toLowerCase())
    ) {
      out.push(full);
    }
  }
  return out;
}

/** A local skill hub: sources on disk plus a persisted BM25 index. */
export class SkillHub {
  readonly home: string;
  readonly store: SourceStore;
  private cached: SkillIndex | undefined;

  constructor(home: string = defaultHome()) {
    this.home = home;
    this.store = new SourceStore(home);
  }

  get indexFile(): string {
    return join(this.home, "index.json");
  }

  sources(): Source[] {
    return this.store.list();
  }

  addSource(
    location: string,
    options: { name?: string; ref?: string; subdir?: string } = {},
  ): Source {
    return this.store.add(location, options);
  }

  removeSource(name: string): Source {
    const removed = this.store.remove(name);
    if (existsSync(this.indexFile)) this.reindex();
    return removed;
  }

  /** Fetches sources, then rebuilds the index. */
  sync(names?: string[]): SkillIndex {
    this.store.sync(names);
    return this.reindex();
  }

  /** Rebuilds the index from every source currently on disk. */
  reindex(): SkillIndex {
    const skills: SkillRecord[] = [];
    for (const source of this.store.list()) {
      const root = sourceRoot(source);
      if (!existsSync(root)) continue;
      for (const file of walk(root)) {
        const meta = readSkill(file);
        if (!meta) continue;
        const relativePath = relative(source.path, file).split(sep).join("/");
        skills.push({
          id: `${source.name}/${relativePath}`,
          source: source.name,
          path: file,
          relativePath,
          name: meta.name,
          description: meta.description,
          tags: meta.tags,
          intents: meta.intents,
          tools: meta.tools,
          tokens: estimateTokens(meta.body),
          hash: meta.hash,
          fields: analyzeFields({
            name: meta.name.replace(/[-_]/g, " "),
            tags: meta.tags.join(" "),
            intents: meta.intents.join(" "),
            description: meta.description,
            headings: meta.headings.join(" "),
            body: meta.body,
          }),
        });
      }
    }
    const index: SkillIndex = {
      version: INDEX_VERSION,
      generatedAt: new Date().toISOString(),
      stats: corpusStats(skills.map((s) => s.fields)),
      skills,
    };
    mkdirSync(this.home, { recursive: true });
    writeFileSync(this.indexFile, JSON.stringify(index));
    this.cached = index;
    return index;
  }

  /** Loads the persisted index, building it on first use. */
  index(): SkillIndex {
    if (this.cached) return this.cached;
    if (!existsSync(this.indexFile)) return this.reindex();
    const data = JSON.parse(readFileSync(this.indexFile, "utf8")) as SkillIndex;
    if (data.version !== INDEX_VERSION) return this.reindex();
    this.cached = data;
    return data;
  }

  search(query: string, options: SearchOptions = {}): SearchResult[] {
    const index = this.index();
    const terms = tokenize(query);
    const tags = (options.tags ?? []).map((t) => t.toLowerCase());
    const scored: SearchResult[] = [];
    for (const skill of index.skills) {
      if (options.source && skill.source !== options.source) continue;
      if (tags.some((t) => !skill.tags.includes(t))) continue;
      const { score, matched } = terms.length
        ? scoreDocument(terms, skill.fields, index.stats)
        : { score: 0, matched: [] as string[] };
      if (terms.length && score <= 0) continue;
      scored.push({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        source: skill.source,
        path: skill.path,
        tags: skill.tags,
        tools: skill.tools,
        tokens: skill.tokens,
        score: Math.round(score * 10000) / 10000,
        matched,
      });
    }
    scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const top = scored[0]?.score ?? 0;
    const floor = (options.minRelativeScore ?? 0) * top;
    return scored.filter((r) => r.score >= floor).slice(0, options.limit ?? 10);
  }

  get(id: string): SkillRecord {
    const skill = this.index().skills.find((s) => s.id === id || s.name === id);
    if (!skill) throw new HubError(`Unknown skill '${id}'`);
    return skill;
  }

  /** Returns the full text of a skill file. */
  content(id: string): string {
    return readFileSync(this.get(id).path, "utf8");
  }

  /** Returns the single best matching skill and its content, if any matches. */
  best(
    query: string,
    options: SearchOptions = {},
  ): { result: SearchResult; content: string } | undefined {
    const [result] = this.search(query, { ...options, limit: 1 });
    return result ? { result, content: readFileSync(result.path, "utf8") } : undefined;
  }

  tags(): Array<{ tag: string; count: number }> {
    const counts = new Map<string, number>();
    for (const skill of this.index().skills) {
      for (const tag of skill.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }
}
