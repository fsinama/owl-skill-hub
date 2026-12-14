import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { parse as parseYaml } from "yaml";

/** Metadata extracted from one skill file. */
export interface SkillMeta {
  name: string;
  description: string;
  tags: string[];
  intents: string[];
  tools: string[];
  headings: string[];
  body: string;
  hash: string;
}

const INTENT_KEYS = [
  "intents",
  "intent",
  "triggers",
  "when_to_use",
  "use_when",
  "use-when",
  "when-to-use",
];
const TOOL_KEYS = ["allowed-tools", "allowed_tools", "tools"];
const BODY_KEYS = ["instructions", "prompt", "body", "content", "system"];

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function firstList(data: Record<string, unknown>, keys: string[]): string[] {
  for (const key of keys) {
    const list = toList(data[key]);
    if (list.length) return list;
  }
  return [];
}

function splitFrontmatter(
  text: string,
): { data: Record<string, unknown>; body: string } | undefined {
  const m = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\s*(?:\n|$)/.exec(text);
  if (!m) return undefined;
  const data: unknown = parseYaml(m[1] ?? "");
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  return { data: data as Record<string, unknown>, body: text.slice(m[0].length) };
}

function headingsOf(body: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(line)) inFence = !inFence;
    const h = inFence ? null : /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (h?.[1]) out.push(h[1]);
  }
  return out;
}

/**
 * Parses a skill from Markdown with YAML frontmatter, or from a YAML file.
 * Returns undefined when the file is not a skill (no name and description).
 */
export function parseSkill(text: string, fileName: string): SkillMeta | undefined {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const ext = extname(fileName).toLowerCase();
  let data: Record<string, unknown>;
  let body: string;
  try {
    if (ext === ".yaml" || ext === ".yml") {
      const parsed: unknown = parseYaml(normalized);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
      data = parsed as Record<string, unknown>;
      const key = BODY_KEYS.find((k) => typeof data[k] === "string");
      body = key ? String(data[key]) : "";
    } else {
      const split = splitFrontmatter(normalized);
      if (!split) return undefined;
      data = split.data;
      body = split.body;
    }
  } catch {
    return undefined;
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const description = typeof data.description === "string" ? data.description.trim() : "";
  if (!name || !description) return undefined;
  const metadata =
    data.metadata && typeof data.metadata === "object"
      ? (data.metadata as Record<string, unknown>)
      : {};
  return {
    name,
    description,
    tags: [
      ...new Set([...toList(data.tags), ...toList(metadata.tags)].map((t) => t.toLowerCase())),
    ],
    intents: [...firstList(data, INTENT_KEYS), ...firstList(metadata, INTENT_KEYS)],
    tools: firstList(data, TOOL_KEYS),
    headings: headingsOf(body),
    body: body.trim(),
    hash: createHash("sha256").update(normalized).digest("hex").slice(0, 16),
  };
}

export function readSkill(path: string): SkillMeta | undefined {
  return parseSkill(readFileSync(path, "utf8"), path);
}
