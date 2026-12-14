import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SkillHub } from "../src/hub.ts";
import { validateArguments } from "../src/mcp.ts";
import { createHubServer } from "../src/server.ts";
import { root, skillsFixture, tempDir } from "./helpers.ts";

function hubServer() {
  const hub = new SkillHub(tempDir());
  hub.addSource(skillsFixture, { name: "fixtures" });
  hub.reindex();
  return { hub, server: createHubServer(hub) };
}

describe("MCP server", () => {
  it("negotiates the protocol version and lists tools", async () => {
    const { server } = hubServer();
    const init = await server.handle({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      },
    });
    assert.equal(
      (init?.result as { protocolVersion: string } | undefined)?.protocolVersion,
      "2025-06-18",
    );
    const fallback = await server.handle({
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    });
    assert.equal(
      (fallback?.result as { protocolVersion: string } | undefined)?.protocolVersion,
      "2025-11-25",
    );
    const list = await server.handle({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const names = (list?.result as { tools: { name: string }[] } | undefined)?.tools.map(
      (t) => t.name,
    );
    assert.deepEqual(names, ["search_skills", "best_skill", "get_skill", "list_tags"]);
  });

  it("handles errors, notifications and argument validation", async () => {
    const { server } = hubServer();
    assert.equal(
      await server.handle({ jsonrpc: "2.0", method: "notifications/initialized" }),
      undefined,
    );
    const unknown = await server.handle({ jsonrpc: "2.0", id: 1, method: "nope" });
    assert.equal(unknown?.error?.code, -32601);
    const badTool = await server.handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "x" },
    });
    assert.equal(badTool?.error?.code, -32602);
    const missing = await server.handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_skill", arguments: {} },
    });
    assert.equal((missing?.result as { isError: boolean } | undefined)?.isError, true);
    const thrown = await server.handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_skill", arguments: { id: "missing" } },
    });
    assert.match(JSON.stringify(thrown?.result), /Unknown skill/);
    assert.deepEqual(validateArguments({ properties: { n: { type: "number" } } }, { n: 2 }), []);
    assert.equal(
      validateArguments({ properties: { n: { type: "string", enum: ["a"] } } }, { n: "b" }).length,
      1,
    );
  });

  it("interoperates with the official MCP SDK client over stdio", async () => {
    const { hub } = hubServer();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(root, "src", "bin.ts"), "--home", hub.home, "serve"],
      stderr: "pipe",
    });
    const client = new Client({ name: "owl-test", version: "1.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      assert.equal(tools.length, 4);
      const search = await client.callTool({
        name: "search_skills",
        arguments: { query: "release notes" },
      });
      const structured = search.structuredContent as { results: { name: string }[] };
      assert.equal(structured.results[0]?.name, "git-changelog");
      const best = await client.callTool({
        name: "best_skill",
        arguments: { query: "pdf report", tags: ["pdf"] },
      });
      const content = best.content as Array<{ type: string; text: string }>;
      assert.match(content[0]?.text ?? "", /name: pdf-report/);
    } finally {
      await client.close();
    }
  });
});
