import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function loadAskUserModule() {
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js"), "utf8");
  const mod = { exports: {} };
  const ctx = {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (id === "crypto") return globalThis.crypto;
      throw new Error(`Unexpected require(${id})`);
    },
    console,
    setTimeout,
    clearTimeout,
    Buffer,
    URL,
    AbortController,
  };
  vm.runInNewContext(src, ctx, { filename: "askUserQuestion.js" });
  return mod.exports;
}

function makeStreamingRes() {
  const res = new EventEmitter();
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.chunks = [];
  res.droppedAfterEnd = [];
  res.writeHead = (code) => {
    res.statusCode = code;
    res.headersSent = true;
    return res;
  };
  res.write = (chunk) => {
    const str = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    if (res.writableEnded || res.destroyed) {
      res.droppedAfterEnd.push(str);
      return false;
    }
    res.chunks.push(str);
    return true;
  };
  res.end = (chunk) => {
    if (res.writableEnded || res.destroyed) return res;
    if (chunk !== undefined && chunk !== null && typeof chunk !== "function") {
      res.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
    }
    res.writableEnded = true;
    res.emit("finish");
    return res;
  };
  res.destroy = () => {
    res.destroyed = true;
    res.emit("close");
    return res;
  };
  return res;
}

test("wrapResWithAskUserQuestionPause: forwards async piped SSE text chunks after onResume returns", async () => {
  const auq = loadAskUserModule();
  const state = auq.createQuestionState();
  const realRes = makeStreamingRes();

  const upstreamStream = new PassThrough();
  const wrapped = auq.wrapResWithAskUserQuestionPause(realRes, {
    origReqObj: { contents: [{ role: "user", parts: [{ text: "Ask me my favorite color" }] }] },
    conversationId: "conv-sse-resume-1",
    modelHint: "gemini-4-neon-high",
    state,
    onResume: async (_resumedReqObj, resumeRes) => {
      // Simulate accountProxy.js sendAttemptToClient(): writes headers + initialRawBuffer
      // (thought frame only), pipes upstreamStream to resumeRes, and returns immediately
      // before upstreamStream emits the remaining text frames.
      resumeRes.writeHead(200, { "Content-Type": "text/event-stream" });
      resumeRes.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ thought: true, text: "User input specifies red." }] } }],
        })}\n\n`
      );
      upstreamStream.pipe(resumeRes);
    },
  });

  wrapped.writeHead(200, { "Content-Type": "text/event-stream" });
  wrapped.write(
    `data: ${JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: {
                  id: "fc-1",
                  name: "ask_user_question",
                  args: {
                    questions: [
                      {
                        id: "q1",
                        header: "Color",
                        question: "Which color?",
                        options: [
                          { label: "Red", recommended: true },
                          { label: "Blue", recommended: false },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      ],
    })}\n\n`
  );
  wrapped.end();

  await new Promise((r) => setTimeout(r, 10));
  const pendingList = state.getPending({ conversationId: "conv-sse-resume-1" });
  assert.equal(pendingList.length, 1, "expected 1 pending question");

  const finished = new Promise((resolve) => {
    realRes.once("finish", resolve);
  });

  const sub = state.submitAnswer({ id: pendingList[0].id, answers: { q1: { kind: "preset", value: "Red" } } });
  assert.equal(sub.ok, true);

  // Simulate async SSE text delta arriving from upstream after onResume already returned.
  await new Promise((r) => setTimeout(r, 25));
  upstreamStream.write(
    `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: "You chose Red!" }] }, finishReason: "STOP" }],
    })}\n\n`
  );
  upstreamStream.write("data: [DONE]\n\n");
  upstreamStream.end();

  await Promise.race([
    finished,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Timed out waiting for realRes finish")), 1500)),
  ]);

  const combined = realRes.chunks.join("");
  assert.equal(realRes.droppedAfterEnd.length, 0, `Dropped writes after premature end: ${realRes.droppedAfterEnd.join("")}`);
  assert.match(combined, /You chose Red!/, "Resumed SSE stream must deliver final text to consumer");
});
