<p align="center"><img src="docs/banner.svg" alt="owl-skill-hub" width="100%"></p>

# owl-skill-hub

[![CI](https://github.com/fsinama/owl-skill-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/fsinama/owl-skill-hub/actions/workflows/ci.yml)

Local indexer for Markdown and YAML agent skills pulled from Git repositories, with BM25 search that returns only the one skill a task needs, as a CLI and an MCP server.

## Problem

Loading every skill into an agent's context wastes tokens and confuses routing. owl-skill-hub indexes skill collections from any Git repository or folder, ranks them against a task description, and hands the agent a single skill body.

## Quick start

```bash
npm install -g github:fsinama/owl-skill-hub
owl-skill-hub source add https://github.com/anthropics/skills.git
owl-skill-hub best "fill in a PDF form"
```

## Example

Input:

```bash
owl-skill-hub source add ./team-skills --name team
owl-skill-hub search "write release notes from git commits"
```

Output:

```text
Added local source 'team' with 4 skills
8.467  team/git-changelog/SKILL.md
       Generate a CHANGELOG section from Git history. Use when preparing a release.
```

`owl-skill-hub best "release notes"` then prints only that file:

```markdown
---
name: git-changelog
description: Generate a CHANGELOG section from Git history. Use when preparing a release.
tags: [git, release]
intents:
  - write release notes
  - summarize commits between two tags
allowed-tools: Bash, Read
---

## Instructions
...
```

## Architecture and configuration

```text
src/
  sources.ts   source registry, git clone and fetch (shallow, via the git CLI)
  skill.ts     skill parsing: Markdown frontmatter or YAML files
  text.ts      tokenizer, light English stemmer, token estimate
  bm25.ts      BM25F scoring with field boosts
  hub.ts       SkillHub: indexing, search, best match, persistence
  server.ts    MCP tools
  mcp.ts       dependency-free MCP stdio server (JSON-RPC 2.0)
  cli.ts       command line interface
```

### What is indexed

Every `.md`, `.markdown`, `.yaml` and `.yml` file that declares a `name` and a `description` (README, CHANGELOG and LICENSE files, dot directories and `node_modules` are skipped). Recognized metadata:

| Key | Purpose |
| --- | --- |
| `name`, `description` | Required |
| `tags` (or `metadata.tags`) | Exact-match filters and a boosted search field |
| `intents`, `triggers`, `when_to_use`, `use_when` | Phrases that describe when to use the skill |
| `allowed-tools`, `tools` | Reported in results, used by owl-agent-forge |
| `instructions`, `prompt`, `body` | Body of YAML skills |

### Ranking

BM25F (k1 = 1.2, b = 0.75) over six fields with boosts: name 3, tags 2.5, intents 2, description 2, headings 1.5, body 1. Terms are lowercased, accent-folded, split on camelCase and punctuation, filtered for stopwords and stemmed, so "generating reports" matches "generate report".

### Storage

Data lives in `$OWL_SKILL_HUB_HOME` (default `~/.owl-skill-hub`): `sources.json`, `sources/<name>` clones and `index.json`. Use `--home <dir>` per command to keep project-specific hubs.

### Commands

| Command | Description |
| --- | --- |
| `source add <git-url\|dir> [--name] [--ref] [--subdir] [--no-sync]` | Register and sync a source |
| `source list`, `source remove <name>` | Manage sources |
| `sync [name...]` | Fetch Git sources and rebuild the index |
| `index` | Rebuild the index from disk |
| `search <query> [--tag t] [--source s] [--limit n] [--json]` | Rank skills (exit 1 when nothing matches) |
| `best <query> [--tag t] [--json]` | Print only the best skill |
| `show <id-or-name>`, `tags` | Inspect the index |
| `serve` | MCP server on stdio |

### MCP server

```json
{
  "mcpServers": {
    "skills": { "command": "owl-skill-hub", "args": ["serve"] }
  }
}
```

Tools: `search_skills` (ranked metadata only), `best_skill` (one full skill), `get_skill` (by id or name) and `list_tags`. The server is tested against the official MCP TypeScript SDK client.

### Library

```ts
import { SkillHub } from "owl-skill-hub";

const hub = new SkillHub("/tmp/hub");
hub.addSource("./skills");
hub.reindex();
const best = hub.best("audit a docker compose file");
```

### Development

```bash
npm install
npm run lint
npm test
```

## License

MIT, see [LICENSE](LICENSE).
