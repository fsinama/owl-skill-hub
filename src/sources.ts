import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface Source {
  name: string;
  type: "git" | "local";
  /** Git URL or absolute local directory. */
  location: string;
  ref?: string;
  /** Sub-directory inside the source to index. */
  subdir?: string;
  /** Absolute directory that is indexed (clone directory for Git sources). */
  path: string;
  syncedAt?: string;
  commit?: string;
}

export class HubError extends Error {
  override name = "HubError";
}

const GIT_URL = /^(?:https?:\/\/|ssh:\/\/|git@|git:\/\/|file:\/\/)|\.git$/;

export function isGitLocation(location: string): boolean {
  return GIT_URL.test(location);
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/\.git$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "source"
  );
}

export function defaultSourceName(location: string): string {
  const trimmed = location.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/:]/).filter(Boolean);
  const last = parts.pop() ?? trimmed;
  const owner = isGitLocation(location) ? parts.pop() : undefined;
  return slugify(
    owner && !/^(github\.com|gitlab\.com|bitbucket\.org)$/.test(owner) ? `${owner}-${last}` : last,
  );
}

function git(args: string[], cwd?: string): string {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new HubError(`git ${args[0]} failed: ${stderr || (error as Error).message}`);
  }
}

export class SourceStore {
  readonly file: string;
  readonly cloneRoot: string;

  constructor(home: string) {
    this.file = join(home, "sources.json");
    this.cloneRoot = join(home, "sources");
  }

  list(): Source[] {
    if (!existsSync(this.file)) return [];
    const data: unknown = JSON.parse(readFileSync(this.file, "utf8"));
    return Array.isArray(data) ? (data as Source[]) : [];
  }

  private save(sources: Source[]): void {
    mkdirSync(resolve(this.file, ".."), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(sources, null, 2)}\n`);
  }

  add(location: string, options: { name?: string; ref?: string; subdir?: string } = {}): Source {
    const sources = this.list();
    const name = slugify(options.name ?? defaultSourceName(location));
    if (sources.some((s) => s.name === name)) {
      throw new HubError(`A source named '${name}' already exists`);
    }
    let source: Source;
    if (isGitLocation(location)) {
      source = { name, type: "git", location, path: join(this.cloneRoot, name) };
    } else {
      const dir = resolve(location);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        throw new HubError(`Local source '${location}' is not a directory`);
      }
      source = { name, type: "local", location: dir, path: dir };
    }
    if (options.ref) source.ref = options.ref;
    if (options.subdir) source.subdir = options.subdir;
    this.save([...sources, source]);
    return source;
  }

  remove(name: string): Source {
    const sources = this.list();
    const source = sources.find((s) => s.name === name);
    if (!source) throw new HubError(`Unknown source '${name}'`);
    if (source.type === "git" && source.path.startsWith(this.cloneRoot)) {
      rmSync(source.path, { recursive: true, force: true });
    }
    this.save(sources.filter((s) => s.name !== name));
    return source;
  }

  /** Clones or updates Git sources. Local sources only get a timestamp. */
  sync(names?: string[]): Source[] {
    const sources = this.list();
    const targets = names?.length ? sources.filter((s) => names.includes(s.name)) : sources;
    for (const name of names ?? []) {
      if (!sources.some((s) => s.name === name)) throw new HubError(`Unknown source '${name}'`);
    }
    for (const source of targets) {
      if (source.type === "git") {
        if (existsSync(join(source.path, ".git"))) {
          git(["fetch", "--depth", "1", "origin", source.ref ?? "HEAD"], source.path);
          git(["reset", "--hard", "FETCH_HEAD"], source.path);
        } else {
          mkdirSync(this.cloneRoot, { recursive: true });
          const args = ["clone", "--depth", "1"];
          if (source.ref) args.push("--branch", source.ref);
          git([...args, source.location, source.path]);
        }
        source.commit = git(["rev-parse", "HEAD"], source.path);
      } else if (!existsSync(source.path)) {
        throw new HubError(`Local source '${source.name}' no longer exists at ${source.path}`);
      }
      source.syncedAt = new Date().toISOString();
    }
    this.save(sources);
    return targets;
  }
}

export function sourceRoot(source: Source): string {
  return source.subdir ? join(source.path, source.subdir) : source.path;
}

export function displayLocation(source: Source): string {
  return source.type === "git" ? source.location : basename(source.location);
}
