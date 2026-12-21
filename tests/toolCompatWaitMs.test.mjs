import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const toolCompat = require("../patches/antigravity/toolCompat.js");
const personaMod = require("../patches/antigravity/personaMod.js");

test("coerceToolCallArgs coerces string WaitMsBeforeAsync to integer", () => {
  const args = { CommandLine: "uptime", WaitMsBeforeAsync: "5000", toolSummary: "Check uptime" };
  const out = toolCompat.coerceToolCallArgs("run_command", args);
  assert.equal(out.WaitMsBeforeAsync, 5000);
  assert.equal(typeof out.WaitMsBeforeAsync, "number");
  assert.equal(out.CommandLine, "uptime");
  assert.equal(out.toolSummary, "Check uptime");
  assert.equal(args.WaitMsBeforeAsync, "5000");
});

test("coerceToolCallArgs drops non-numeric WaitMsBeforeAsync so call proceeds with default", () => {
  const args = { CommandLine: "uptime", WaitMsBeforeAsync: "abc", toolSummary: "Check uptime" };
  const out = toolCompat.coerceToolCallArgs("run_command", args);
  assert.equal("WaitMsBeforeAsync" in out, false);
  assert.equal(out.CommandLine, "uptime");
  assert.equal(out.toolSummary, "Check uptime");
});

test("coerceToolCallArgs passes numeric WaitMsBeforeAsync through unchanged", () => {
  const args = { CommandLine: "uptime", WaitMsBeforeAsync: 5000, toolSummary: "Check uptime" };
  const out = toolCompat.coerceToolCallArgs("run_command", args);
  assert.equal(out, args);
  assert.equal(out.WaitMsBeforeAsync, 5000);
});

test("coerceToolCallArgs applies to other exec-like tools and namespaced tool names", () => {
  for (const toolName of [
    "run_command",
    "default_api:run_command",
    "shell",
    "run_terminal_cmd",
    "bash",
    "exec",
    "execute_command",
    "terminal",
    "run_shell_command",
  ]) {
    const coerced = toolCompat.coerceToolCallArgs(toolName, {
      CommandLine: "ls",
      WaitMsBeforeAsync: "20000",
      timeout: "30",
      timeoutMs: "1500",
    });
    assert.equal(coerced.WaitMsBeforeAsync, 20000, `${toolName} WaitMsBeforeAsync`);
    assert.equal(coerced.timeout, 30, `${toolName} timeout`);
    assert.equal(coerced.timeoutMs, 1500, `${toolName} timeoutMs`);

    const dropped = toolCompat.coerceToolCallArgs(toolName, {
      CommandLine: "ls",
      WaitMsBeforeAsync: "abc",
      timeout: "nope",
    });
    assert.equal("WaitMsBeforeAsync" in dropped, false, `${toolName} drops invalid WaitMsBeforeAsync`);
    assert.equal("timeout" in dropped, false, `${toolName} drops invalid timeout`);
  }
});

test("coerceToolCallArgs uses schema integer types and respects non-integer schema types", () => {
  const schemaProps = {
    limit: { type: "integer" },
    offset: { type: "int64" },
    tag: { type: "string" },
    timeout: { type: "string" },
  };
  const out = toolCompat.coerceToolCallArgs(
    "custom_tool",
    { limit: "25", offset: "not-a-num", tag: "42", timeout: "30" },
    schemaProps
  );
  assert.equal(out.limit, 25);
  assert.equal("offset" in out, false);
  assert.equal(out.tag, "42");

  const execOut = toolCompat.coerceToolCallArgs(
    "shell",
    { timeout: "30", WaitMsBeforeAsync: "5000" },
    { timeout: { type: "string" }, WaitMsBeforeAsync: { type: "integer" } }
  );
  assert.equal(execOut.timeout, "30");
  assert.equal(execOut.WaitMsBeforeAsync, 5000);
});

test("coerceToolCallArgs drops floats, booleans, objects, and empty strings for integer params", () => {
  for (const bad of ["", "  ", "12.5", 12.5, true, false, null, {}, []]) {
    const out = toolCompat.coerceToolCallArgs("run_command", {
      CommandLine: "true",
      WaitMsBeforeAsync: bad,
    });
    assert.equal("WaitMsBeforeAsync" in out, false, `expected drop for ${JSON.stringify(bad)}`);
  }
});

test("personaMod outgoing Gemini converters coerce WaitMsBeforeAsync before dispatch", () => {
  const runCmdSchema = new Map([
    [
      "run_command",
      {
        type: "object",
        properties: {
          CommandLine: { type: "string" },
          WaitMsBeforeAsync: { type: "integer" },
          NotificationTimeoutSeconds: { type: "integer" },
          toolSummary: { type: "string" },
        },
      },
    ],
  ]);

  // Anthropic non-stream response
  const anthResp = personaMod.anthropicResponseToGemini(
    {
      content: [
        {
          type: "tool_use",
          id: "toolu_1",
          name: "run_command",
          input: { CommandLine: "uptime", WaitMsBeforeAsync: "5000", NotificationTimeoutSeconds: "bad", toolSummary: "t" },
        },
      ],
      stop_reason: "tool_use",
    },
    "MiniMax-M3.1-Flash",
    null,
    runCmdSchema
  );
  const anthArgs = anthResp.response.candidates[0].content.parts[0].functionCall.args;
  assert.equal(anthArgs.WaitMsBeforeAsync, 5000);
  assert.equal("NotificationTimeoutSeconds" in anthArgs, false);

  // Anthropic SSE stream
  const anthState = { toolSchemas: runCmdSchema };
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_start",
    { index: 0, content_block: { type: "tool_use", id: "toolu_2", name: "run_command", input: {} } },
    anthState
  );
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_delta",
    {
      index: 0,
      delta: {
        type: "input_json_delta",
        partial_json: JSON.stringify({ CommandLine: "uptime", WaitMsBeforeAsync: "20000", toolSummary: "t" }),
      },
    },
    anthState
  );
  const anthSseFrame = personaMod.anthropicSseEventToGeminiChunk("content_block_stop", { index: 0 }, anthState);
  const anthSseObj = JSON.parse(anthSseFrame.replace(/^data:\s*/, "").trim());
  assert.equal(anthSseObj.response.candidates[0].content.parts[0].functionCall.args.WaitMsBeforeAsync, 20000);

  // OpenAI non-stream response
  const oaiResp = personaMod.openAIResponseToGemini(
    {
      choices: [
        {
          message: {
            tool_calls: [
              {
                id: "call_1",
                function: {
                  name: "run_command",
                  arguments: JSON.stringify({ CommandLine: "uptime", WaitMsBeforeAsync: "abc", toolSummary: "t" }),
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    },
    "DeepSeek-Flash",
    null,
    runCmdSchema
  );
  const oaiArgs = oaiResp.response.candidates[0].content.parts[0].functionCall.args;
  assert.equal("WaitMsBeforeAsync" in oaiArgs, false);
  assert.equal(oaiArgs.CommandLine, "uptime");

  // OpenAI SSE stream
  const oaiState = { toolSchemas: runCmdSchema };
  personaMod.openAIChunkToGeminiSse(
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call_2",
                function: {
                  name: "shell",
                  arguments: JSON.stringify({ CommandLine: "uptime", WaitMsBeforeAsync: "7500" }),
                },
              },
            ],
          },
        },
      ],
    },
    oaiState
  );
  const oaiSseFrame = personaMod.openAIChunkToGeminiSse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }, oaiState);
  const oaiSseObj = JSON.parse(oaiSseFrame.replace(/^data:\s*/, "").trim());
  assert.equal(oaiSseObj.response.candidates[0].content.parts[0].functionCall.args.WaitMsBeforeAsync, 7500);

  // DSML text fallback
  const dsml = [
    "<｜DSML｜function_calls>",
    '<｜DSML｜invoke name="run_command">',
    '<｜DSML｜parameter name="CommandLine" string="true">uptime</｜DSML｜parameter>',
    '<｜DSML｜parameter name="WaitMsBeforeAsync" string="true">5000</｜DSML｜parameter>',
    "</｜DSML｜invoke>",
    "</｜DSML｜function_calls>",
  ].join("\n");
  const parsedDsml = personaMod.extractDsmlToolCallsFromText(dsml, null, runCmdSchema);
  assert.equal(parsedDsml.toolCalls.length, 1);
  assert.equal(parsedDsml.toolCalls[0].args.WaitMsBeforeAsync, 5000);
});
