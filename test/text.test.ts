import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSkill } from "../src/skill.ts";
import { estimateTokens, stem, tokenize } from "../src/text.ts";

describe("text", () => {
  it("stems plurals and verb forms to a shared root", () => {
    assert.equal(stem("reports"), stem("report"));
    assert.equal(stem("generating"), stem("generate"));
    assert.equal(stem("libraries"), "library");
    assert.equal(stem("audited"), stem("audit"));
    assert.equal(stem("class"), "class");
  });

  it("tokenizes, drops stopwords and splits camelCase and kebab-case", () => {
    assert.deepEqual(tokenize("Generate the CHANGELOG for gitHistory"), [
      "generat",
      "changelog",
      "git",
      "history",
    ]);
    assert.deepEqual(tokenize("docker-compose.yml"), ["docker", "compos", "yml"]);
    assert.deepEqual(tokenize("R\u00e9sum\u00e9"), ["resum"]);
  });

  it("estimates tokens", () => {
    assert.equal(estimateTokens(""), 0);
    assert.ok(estimateTokens("one two three four") > 3);
  });
});

describe("parseSkill", () => {
  it("reads Markdown frontmatter, tags, intents, tools and headings", () => {
    const skill = parseSkill(
      "---\nname: a\ndescription: Does A. Use when A.\ntags: [X, y]\nwhen_to_use: first, second\nallowed-tools: Read, Bash\n---\n## Steps\n```\n## not a heading\n```\nBody\n",
      "SKILL.md",
    );
    assert.ok(skill);
    assert.deepEqual(skill.tags, ["x", "y"]);
    assert.deepEqual(skill.intents, ["first", "second"]);
    assert.deepEqual(skill.tools, ["Read", "Bash"]);
    assert.deepEqual(skill.headings, ["Steps"]);
    assert.match(skill.hash, /^[0-9a-f]{16}$/);
  });

  it("reads YAML skills with an instructions body", () => {
    const skill = parseSkill(
      "name: y\ndescription: Y skill.\ninstructions: Do Y.\nmetadata:\n  tags: [db]\n",
      "y.yaml",
    );
    assert.equal(skill?.body, "Do Y.");
    assert.deepEqual(skill?.tags, ["db"]);
  });

  it("ignores files that are not skills", () => {
    assert.equal(parseSkill("# Title\n", "a.md"), undefined);
    assert.equal(parseSkill("---\nname: only-name\n---\n", "a.md"), undefined);
    assert.equal(parseSkill("---\n: bad: [\n---\n", "a.md"), undefined);
    assert.equal(parseSkill("- a\n- b\n", "a.yml"), undefined);
  });
});
