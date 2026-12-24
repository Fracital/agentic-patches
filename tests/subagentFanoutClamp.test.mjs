import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

const {
  clampSwarmFanoutInGeminiText,
  createSseSwarmClampProcessor,
  DEFAULT_SWARM_MAX_FANOUT,
} = require(path.join(ROOT, "patches", "antigravity", "accountProxy.js"));
const personaMod = require(path.join(ROOT, "patches", "antigravity", "personaMod.js"));

function makeInvokeSubagentPart(i) {
  return {
    functionCall: {
      name: "invoke_subagent",
      args: { TypeName: "self", Role: `Worker ${i}`, Prompt: `task ${i}` },
    },
  };
}

test("clampSwarmFanoutInGeminiText caps 160 invoke_subagent calls in JSON response to default maxFanout", () => {
  const parts = Array.from({ length: 160 }, (_, i) => makeInvokeSubagentPart(i));
  const raw = JSON.stringify({
    response: {
      candidates: [{ content: { role: "model", parts } }],
    },
  });
  const budget = { remaining: DEFAULT_SWARM_MAX_FANOUT, maxFanout: DEFAULT_SWARM_MAX_FANOUT, clamped: 0, dropped: 0 };
  const clamped = JSON.parse(clampSwarmFanoutInGeminiText(raw, { maxFanout: DEFAULT_SWARM_MAX_FANOUT, budget }));
  const outParts = clamped.response.candidates[0].content.parts;
  assert.equal(outParts.length, DEFAULT_SWARM_MAX_FANOUT);
  assert.equal(budget.dropped, 160 - DEFAULT_SWARM_MAX_FANOUT);
  assert.equal(outParts[0].functionCall.args.Role, "Worker 0");
  assert.equal(outParts[outParts.length - 1].functionCall.args.Role, `Worker ${DEFAULT_SWARM_MAX_FANOUT - 1}`);
});

test("createSseSwarmClampProcessor caps 160 streamed invoke_subagent SSE frames to maxFanout", () => {
  const proc = createSseSwarmClampProcessor({ maxFanout: 6 });
  let output = "";
  for (let i = 0; i < 160; i += 1) {
    const frame = `data: ${JSON.stringify({
      candidates: [{ content: { role: "model", parts: [makeInvokeSubagentPart(i)] } }],
    })}\n\n`;
    output += proc.pushChunk(frame);
  }
  output += proc.flush();

  const surviving = [];
  for (const line of output.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const parsed = JSON.parse(line.slice(5).trim());
    for (const p of parsed.candidates?.[0]?.content?.parts || []) {
      if (p.functionCall?.name === "invoke_subagent") surviving.push(p.functionCall.args.Role);
    }
  }
  assert.equal(surviving.length, 6);
  assert.equal(proc.budget.dropped, 154);
});

test("mixed swarm add and invoke_subagent calls share the same per-turn fanout budget", () => {
  const parts = [
    { functionCall: { name: "swarm", args: { action: "add", name: "w", n: 4, brief: "work" } } },
    ...Array.from({ length: 10 }, (_, i) => makeInvokeSubagentPart(i)),
  ];
  const raw = JSON.stringify({ candidates: [{ content: { role: "model", parts } }] });
  const budget = { remaining: 6, maxFanout: 6, clamped: 0, dropped: 0 };
  const clamped = JSON.parse(clampSwarmFanoutInGeminiText(raw, { maxFanout: 6, budget }));
  const outParts = clamped.candidates[0].content.parts;
  assert.equal(outParts[0].functionCall.name, "swarm");
  assert.equal(outParts[0].functionCall.args.n, 4);
  const subagents = outParts.filter((p) => p.functionCall?.name === "invoke_subagent");
  assert.equal(subagents.length, 2);
  assert.equal(budget.dropped, 8);
});

test("personaMod.clampSwarmFanoutParts caps invoke_subagent calls while preserving non-spawn tools", () => {
  const parts = [
    { functionCall: { name: "read_file", args: { Path: "/tmp/a" } } },
    { functionCall: { name: "swarm", args: { action: "status" } } },
    ...Array.from({ length: 160 }, (_, i) => makeInvokeSubagentPart(i)),
    { functionCall: { name: "send_message", args: { Recipient: "abc", Message: "hi" } } },
  ];
  const budget = { remaining: 6, maxFanout: 6, clamped: 0, dropped: 0 };
  const out = personaMod.clampSwarmFanoutParts(parts, { maxFanout: 6, budget });
  const names = out.map((p) => p.functionCall?.name);
  assert.equal(names.filter((n) => n === "invoke_subagent").length, 6);
  assert.equal(names.filter((n) => n === "read_file").length, 1);
  assert.equal(names.filter((n) => n === "send_message").length, 1);
  assert.equal(names.filter((n) => n === "swarm").length, 1);
  assert.equal(budget.dropped, 154);
});
