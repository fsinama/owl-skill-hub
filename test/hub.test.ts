import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { SkillHub } from "../src/hub.ts";
import { defaultSourceName, HubError } from "../src/sources.ts";
import { git, makeSkillRepo, skillsFixture, tempDir } from "./helpers.ts";

function localHub(): SkillHub {
  const hub = new SkillHub(tempDir());
  hub.addSource(skillsFixture, { name: "fixtures" });
  hub.reindex();
  return hub;
}

describe("SkillHub with a local source", () => {
  it("indexes skills and skips README files and plain Markdown", () => {
    const hub = localHub();
    const ids = hub
      .index()
      .skills.map((s) => s.id)
      .sort();
    assert.deepEqual(ids, [
      "fixtures/docker-compose-audit/SKILL.md",
      "fixtures/git-changelog/SKILL.md",
      "fixtures/pdf-report/SKILL.md",
      "fixtures/sql-review.yaml",
    ]);
  });

  it("ranks the most relevant skill first", () => {
    const hub = localHub();
    assert.equal(hub.search("write release notes from the git commits")[0]?.name, "git-changelog");
    assert.equal(hub.search("printable PDF report from a spreadsheet csv")[0]?.name, "pdf-report");
    assert.equal(hub.search("review a database migration")[0]?.name, "sql-review");
    assert.equal(
      hub.search("container healthcheck running as root")[0]?.name,
      "docker-compose-audit",
    );
  });

  it("filters by tags and source and honors limits and relative score", () => {
    const hub = localHub();
    const security = hub.search("audit review", { tags: ["security"] }).map((r) => r.name);
    assert.deepEqual(security.sort(), ["docker-compose-audit", "sql-review"]);
    assert.equal(hub.search("audit review", { tags: ["SQL"] }).length, 1);
    assert.equal(hub.search("audit", { source: "other" }).length, 0);
    assert.equal(hub.search("security review audit", { limit: 1 }).length, 1);
    const strict = hub.search("review database migration", { minRelativeScore: 0.99 });
    assert.deepEqual(
      strict.map((r) => r.name),
      ["sql-review"],
    );
    assert.equal(hub.search("zzzz nothing matches").length, 0);
  });

  it("returns only the best skill with its full content", () => {
    const best = localHub().best("summarize commits between two tags");
    assert.equal(best?.result.name, "git-changelog");
    assert.match(best?.content ?? "", /Conventional Commit type/);
    assert.deepEqual(best?.result.tools, ["Bash", "Read"]);
  });

  it("gets skills by id or name, lists tags and persists the index", () => {
    const hub = localHub();
    assert.match(hub.content("pdf-report"), /render a PDF table/);
    assert.equal(hub.get("fixtures/sql-review.yaml").name, "sql-review");
    assert.throws(() => hub.get("missing"), HubError);
    assert.deepEqual(hub.tags()[0], { tag: "security", count: 2 });
    const reopened = new SkillHub(hub.home);
    assert.equal(reopened.index().skills.length, 4);
  });

  it("removes sources and rejects duplicates and missing directories", () => {
    const hub = localHub();
    assert.throws(() => hub.addSource(skillsFixture, { name: "fixtures" }), /already exists/);
    assert.throws(() => hub.addSource(join(skillsFixture, "nope")), /not a directory/);
    hub.removeSource("fixtures");
    assert.equal(hub.index().skills.length, 0);
    assert.throws(() => hub.removeSource("fixtures"), /Unknown source/);
  });
});

describe("SkillHub with a Git source", () => {
  it("clones, indexes and picks up new commits on sync", () => {
    const repo = makeSkillRepo();
    const hub = new SkillHub(tempDir());
    const source = hub.addSource(`file://${repo}`, { name: "team" });
    assert.equal(source.type, "git");
    hub.sync();
    assert.equal(hub.index().skills.length, 4);
    assert.match(hub.sources()[0]?.commit ?? "", /^[0-9a-f]{40}$/);

    writeFileSync(
      join(repo, "k8s-rollout.md"),
      "---\nname: k8s-rollout\ndescription: Roll out a Kubernetes deployment safely. Use when deploying.\n---\nSteps.\n",
    );
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "add rollout skill");
    hub.sync(["team"]);
    assert.equal(hub.search("kubernetes rollout")[0]?.id, "team/k8s-rollout.md");
    assert.throws(() => hub.sync(["unknown"]), /Unknown source/);
  });

  it("indexes a sub-directory only when requested", () => {
    const repo = makeSkillRepo();
    const hub = new SkillHub(tempDir());
    hub.addSource(`file://${repo}`, { name: "team", subdir: "pdf-report" });
    hub.sync();
    assert.deepEqual(
      hub.index().skills.map((s) => s.id),
      ["team/pdf-report/SKILL.md"],
    );
  });

  it("reports clone failures", () => {
    const hub = new SkillHub(tempDir());
    hub.addSource("file:///nonexistent/repo.git", { name: "broken" });
    assert.throws(() => hub.sync(), /git clone failed/);
  });

  it("derives readable source names", () => {
    assert.equal(
      defaultSourceName("https://github.com/anthropics/skills.git"),
      "anthropics-skills",
    );
    assert.equal(defaultSourceName("/home/me/my-skills/"), "my-skills");
  });
});
