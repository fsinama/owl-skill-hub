import type { SkillHub } from "./hub.ts";
import { McpServer, textResult } from "./mcp.ts";

function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined;
}

/** Creates the MCP server exposing search and retrieval tools over a hub. */
export function createHubServer(hub: SkillHub, version = "0.1.0"): McpServer {
  return new McpServer(
    { name: "owl-skill-hub", version },
    [
      {
        name: "search_skills",
        title: "Search skills",
        description:
          "Rank indexed agent skills against a task description with BM25. Returns ids, names, descriptions and scores, not skill bodies.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Task or intent to match" },
            tags: {
              type: "array",
              items: { type: "string" },
              description: "Only skills with all these tags",
            },
            limit: { type: "integer", description: "Maximum results (default 5)" },
          },
          required: ["query"],
        },
        handler(args) {
          const options: Parameters<SkillHub["search"]>[1] = { limit: Number(args.limit ?? 5) };
          const tags = asStringArray(args.tags);
          if (tags) options.tags = tags;
          const results = hub.search(String(args.query), options);
          const text = results.length
            ? results
                .map((r) => `${r.score.toFixed(3)}  ${r.id}  ${r.name}: ${r.description}`)
                .join("\n")
            : "No matching skills.";
          return textResult(text, { results });
        },
      },
      {
        name: "best_skill",
        title: "Best skill",
        description:
          "Return the full content of the single most relevant skill for a task, so only that skill enters the context.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Task or intent to match" },
            tags: { type: "array", items: { type: "string" } },
          },
          required: ["query"],
        },
        handler(args) {
          const tags = asStringArray(args.tags);
          const best = hub.best(String(args.query), tags ? { tags } : {});
          if (!best) return textResult("No matching skill.", { result: null });
          return textResult(best.content, { result: best.result });
        },
      },
      {
        name: "get_skill",
        title: "Get skill",
        description:
          "Return the full content of a skill by id (as returned by search_skills) or by name.",
        inputSchema: {
          type: "object",
          properties: { id: { type: "string", description: "Skill id or name" } },
          required: ["id"],
        },
        handler(args) {
          return textResult(hub.content(String(args.id)));
        },
      },
      {
        name: "list_tags",
        title: "List tags",
        description: "List every tag in the index with the number of skills that carry it.",
        inputSchema: { type: "object", properties: {} },
        handler() {
          const tags = hub.tags();
          return textResult(tags.map((t) => `${t.tag} (${t.count})`).join("\n") || "No tags.", {
            tags,
          });
        },
      },
    ],
    "Use search_skills to find candidate skills, then best_skill or get_skill to load exactly one skill body.",
  );
}
