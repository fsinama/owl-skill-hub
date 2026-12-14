import { parseArgs } from "node:util";
import { defaultHome, type SearchOptions, SkillHub } from "./hub.ts";
import { createHubServer } from "./server.ts";

const HELP = `Usage: owl-skill-hub [--home <dir>] <command> [options]

Commands:
  source add <git-url|dir> [--name n] [--ref r] [--subdir d] [--no-sync]
                                 Register a skill source (Git sources are cloned)
  source list                    List registered sources
  source remove <name>           Remove a source and its clone
  sync [name...]                 Update Git sources and rebuild the index
  index                          Rebuild the index from sources on disk
  search <query> [--tag t] [--limit n] [--json]
                                 Rank skills for a task
  best <query> [--tag t] [--json]
                                 Print only the best matching skill
  show <id-or-name>              Print a skill file
  tags                           List tags with counts
  serve                          Run the MCP server on stdio

Options:
  --home <dir>   Data directory (default: $OWL_SKILL_HUB_HOME or ~/.owl-skill-hub)
  -h, --help     Show this help
`;

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const defaultIO: CliIO = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
};

/** Runs the CLI and resolves with the exit code. */
export async function run(argv: string[], io: CliIO = defaultIO): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        home: { type: "string" },
        name: { type: "string" },
        ref: { type: "string" },
        subdir: { type: "string" },
        "no-sync": { type: "boolean", default: false },
        tag: { type: "string", multiple: true },
        source: { type: "string" },
        limit: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.stdout(HELP);
    return command || values.help ? 0 : 2;
  }
  const hub = new SkillHub((values.home as string | undefined) ?? defaultHome());
  const json = (data: unknown) => io.stdout(`${JSON.stringify(data, null, 2)}\n`);
  const searchOptions = (): SearchOptions => {
    const options: SearchOptions = {};
    if (values.tag) options.tags = values.tag as string[];
    if (values.source) options.source = String(values.source);
    if (values.limit !== undefined) {
      const limit = Number(values.limit);
      if (!Number.isInteger(limit) || limit < 1)
        throw new Error("--limit must be a positive integer");
      options.limit = limit;
    }
    return options;
  };

  try {
    switch (command) {
      case "source": {
        const [action, target] = rest;
        if (action === "add" && target) {
          const options: { name?: string; ref?: string; subdir?: string } = {};
          if (values.name) options.name = String(values.name);
          if (values.ref) options.ref = String(values.ref);
          if (values.subdir) options.subdir = String(values.subdir);
          const source = hub.addSource(target, options);
          if (!values["no-sync"]) {
            const index = hub.sync([source.name]);
            const count = index.skills.filter((s) => s.source === source.name).length;
            io.stdout(
              `Added ${source.type} source '${source.name}' with ${count} skill${count === 1 ? "" : "s"}\n`,
            );
          } else {
            io.stdout(`Added ${source.type} source '${source.name}' (not synced)\n`);
          }
          return 0;
        }
        if (action === "list") {
          const sources = hub.sources();
          if (values.json) json(sources);
          else if (!sources.length)
            io.stdout("No sources. Add one with: owl-skill-hub source add <git-url|dir>\n");
          else
            for (const s of sources)
              io.stdout(`${s.name}\t${s.type}\t${s.location}${s.ref ? `#${s.ref}` : ""}\n`);
          return 0;
        }
        if (action === "remove" && target) {
          hub.removeSource(target);
          io.stdout(`Removed source '${target}'\n`);
          return 0;
        }
        io.stderr("Usage: owl-skill-hub source add|list|remove\n");
        return 2;
      }
      case "sync": {
        const index = hub.sync(rest.length ? rest : undefined);
        io.stdout(`Indexed ${index.skills.length} skills from ${hub.sources().length} sources\n`);
        return 0;
      }
      case "index": {
        const index = hub.reindex();
        io.stdout(`Indexed ${index.skills.length} skills from ${hub.sources().length} sources\n`);
        return 0;
      }
      case "search": {
        const query = rest.join(" ");
        if (!query) throw new Error("search needs a query");
        const results = hub.search(query, searchOptions());
        if (values.json) json(results);
        else if (!results.length) io.stdout("No matching skills.\n");
        else
          for (const r of results)
            io.stdout(`${r.score.toFixed(3)}  ${r.id}\n       ${r.description}\n`);
        return results.length ? 0 : 1;
      }
      case "best": {
        const query = rest.join(" ");
        if (!query) throw new Error("best needs a query");
        const best = hub.best(query, searchOptions());
        if (!best) {
          io.stderr("No matching skill.\n");
          return 1;
        }
        if (values.json) json({ ...best.result, content: best.content });
        else io.stdout(best.content.endsWith("\n") ? best.content : `${best.content}\n`);
        return 0;
      }
      case "show": {
        if (!rest[0]) throw new Error("show needs a skill id or name");
        io.stdout(hub.content(rest[0]));
        return 0;
      }
      case "tags": {
        const tags = hub.tags();
        if (values.json) json(tags);
        else for (const t of tags) io.stdout(`${t.tag}\t${t.count}\n`);
        return 0;
      }
      case "serve": {
        hub.index();
        await createHubServer(hub).connectStdio();
        return 0;
      }
      default:
        io.stderr(`Unknown command '${command}'\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 1;
  }
}
