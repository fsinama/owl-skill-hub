import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { run } from "../src/cli.ts";
import { skillsFixture, tempDir } from "./helpers.ts";

async function cli(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
  });
  return { code, stdout, stderr };
}

describe("cli", () => {
  it("adds a source, searches, prints the best skill and lists tags", async () => {
    const home = tempDir();
    const added = await cli("--home", home, "source", "add", skillsFixture, "--name", "fx");
    assert.equal(added.code, 0, added.stderr);
    assert.match(added.stdout, /Added local source 'fx' with 4 skills/);

    const search = await cli("--home", home, "search", "release", "notes");
    assert.match(search.stdout, /fx\/git-changelog\/SKILL\.md/);
    const json = JSON.parse(
      (await cli("--home", home, "search", "audit", "--tag", "docker", "--json")).stdout,
    );
    assert.equal(json.length, 1);

    const best = await cli("--home", home, "best", "csv", "pdf");
    assert.match(best.stdout, /^---\nname: pdf-report/);
    assert.match((await cli("--home", home, "show", "sql-review")).stdout, /DROP COLUMN/);
    assert.match((await cli("--home", home, "tags")).stdout, /^security\t2$/m);
    assert.match((await cli("--home", home, "source", "list")).stdout, /^fx\tlocal\t/m);
    assert.match((await cli("--home", home, "index")).stdout, /Indexed 4 skills from 1 sources/);
    assert.equal((await cli("--home", home, "source", "remove", "fx")).code, 0);
  });

  it("returns non-zero exit codes for misses and misuse", async () => {
    const home = tempDir();
    assert.equal((await cli("--home", home, "search", "anything")).code, 1);
    assert.equal((await cli("--home", home, "best", "anything")).code, 1);
    assert.equal((await cli("--home", home, "search", "x", "--limit", "0")).code, 1);
    assert.equal((await cli("--home", home, "unknown")).code, 2);
    assert.equal((await cli("--home", home, "source", "bogus")).code, 2);
    assert.equal((await cli()).code, 2);
    assert.equal((await cli("--help")).code, 0);
  });
});
