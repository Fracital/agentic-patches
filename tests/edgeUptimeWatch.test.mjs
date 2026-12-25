import test from "node:test";
import assert from "node:assert/strict";
import {
  createEmptyState,
  parseSystemdProbeOutput,
  reconcileEdgeSnapshot,
} from "../tools/edge-uptime-watch.mjs";

function makeHealthySnapshot() {
  return {
    ssh: {
      reachable: true,
      loadavg: "1.50 1.20 1.00",
      units: {
        "abulxt-edge-wisp.service": { activeState: "active", subState: "running", nRestarts: 2, mainPid: 1234 },
        "edge-mail.service": { activeState: "active", subState: "running", nRestarts: 0, mainPid: 5678 },
      },
      failedUnits: ["systemd-networkd-wait-online.service"],
    },
    http: [
      { name: "wisp.baby", url: "https://wisp.baby/", ok: true, status: 200, latencyMs: 18, error: "" },
    ],
  };
}

test("parseSystemdProbeOutput parses units, failed services, and loadavg", () => {
  const sample = [
    "Id=abulxt-edge-wisp.service",
    "ActiveState=active",
    "SubState=running",
    "NRestarts=3",
    "MainPID=4242",
    "",
    "Id=edge-mail.service",
    "ActiveState=failed",
    "SubState=failed",
    "NRestarts=1",
    "MainPID=0",
    "===FAILED===",
    "* systemd-networkd-wait-online.service loaded failed failed Wait for Network",
    "* kn-gameserver@7.service loaded failed failed Game server 7",
    "===LOAD===",
    "4.20 3.10 2.50 2/300 9999",
  ].join("\n");
  const parsed = parseSystemdProbeOutput(sample);
  assert.equal(parsed.units["abulxt-edge-wisp.service"].nRestarts, 3);
  assert.equal(parsed.units["edge-mail.service"].activeState, "failed");
  assert.deepEqual(parsed.failedUnits, ["systemd-networkd-wait-online.service", "kn-gameserver@7.service"]);
  assert.equal(parsed.loadavg, "4.20 3.10 2.50");
});

test("reconcileEdgeSnapshot seeds healthy baseline quietly and alerts on SSH down/recovery", async () => {
  const state = createEmptyState();
  const sent = [];
  const sendChat = async (msg) => sent.push(msg);

  const a0 = await reconcileEdgeSnapshot(state, makeHealthySnapshot(), { sendChat, fetchJournal: async () => [] });
  assert.equal(a0.length, 0);

  // First SSH failure stays quiet (threshold = 2).
  const a1 = await reconcileEdgeSnapshot(
    state,
    { ssh: { reachable: false, error: "Connection timed out" }, http: makeHealthySnapshot().http },
    { sendChat, fetchJournal: async () => [] }
  );
  assert.equal(a1.length, 0);

  // Second SSH failure alerts once.
  const a2 = await reconcileEdgeSnapshot(
    state,
    { ssh: { reachable: false, error: "Connection timed out" }, http: makeHealthySnapshot().http },
    { sendChat, fetchJournal: async () => [] }
  );
  assert.equal(a2.length, 1);
  assert.ok(sent[0].includes("[EDGE UNRESPONSIVE]"));

  // Third failure does not duplicate.
  const a3 = await reconcileEdgeSnapshot(
    state,
    { ssh: { reachable: false, error: "Connection timed out" }, http: makeHealthySnapshot().http },
    { sendChat, fetchJournal: async () => [] }
  );
  assert.equal(a3.length, 0);

  // Recovery emits once.
  const a4 = await reconcileEdgeSnapshot(state, makeHealthySnapshot(), { sendChat, fetchJournal: async () => [] });
  assert.equal(a4.length, 1);
  assert.ok(sent[1].includes("[EDGE RECOVERED]"));
});

test("reconcileEdgeSnapshot alerts on failed service, NRestarts crash-loop with throttle, unexpected failed unit, and HTTP down/up", async () => {
  const state = createEmptyState();
  const sent = [];
  const sendChat = async (msg) => sent.push(msg);
  const fetchJournal = async () => ["segfault at 0x0"];

  await reconcileEdgeSnapshot(state, makeHealthySnapshot(), { sendChat, fetchJournal, nowMs: 1_000 });

  // Service failed + unexpected failed unit + NRestarts jump.
  const crashSnap = makeHealthySnapshot();
  crashSnap.ssh.units["abulxt-edge-wisp.service"].nRestarts = 3;
  crashSnap.ssh.units["edge-mail.service"].activeState = "failed";
  crashSnap.ssh.units["edge-mail.service"].subState = "failed";
  crashSnap.ssh.failedUnits.push("kn-gameserver@7.service");

  const a1 = await reconcileEdgeSnapshot(state, crashSnap, { sendChat, fetchJournal, nowMs: 2_000 });
  assert.equal(a1.length, 3);
  assert.ok(sent.some((m) => m.includes("[EDGE SERVICE CRASHED/RESTARTED] abulxt-edge-wisp.service NRestarts 2->3")));
  assert.ok(sent.some((m) => m.includes("[EDGE SERVICE DOWN] edge-mail.service")));
  assert.ok(sent.some((m) => m.includes("[EDGE SERVICE FAILED] kn-gameserver@7.service")));
  assert.ok(sent.every((m) => !m.includes("systemd-networkd-wait-online.service")));

  // Throttled restart inside 60s window must not spam.
  crashSnap.ssh.units["abulxt-edge-wisp.service"].nRestarts = 4;
  const a2 = await reconcileEdgeSnapshot(state, crashSnap, { sendChat, fetchJournal, nowMs: 10_000 });
  assert.equal(a2.length, 0);

  // HTTP failure twice alerts once, then recovers.
  const httpFail = makeHealthySnapshot();
  httpFail.http[0] = { name: "wisp.baby", url: "https://wisp.baby/", ok: false, status: 502, latencyMs: 100, error: "HTTP 502" };
  await reconcileEdgeSnapshot(state, httpFail, { sendChat, fetchJournal, nowMs: 20_000 });
  const a3 = await reconcileEdgeSnapshot(state, httpFail, { sendChat, fetchJournal, nowMs: 30_000 });
  assert.ok(a3.some((a) => a.type === "http_down" && a.message.includes("[EDGE HTTP DOWN] wisp.baby")));

  const a4 = await reconcileEdgeSnapshot(state, makeHealthySnapshot(), { sendChat, fetchJournal, nowMs: 40_000 });
  assert.ok(a4.some((a) => a.type === "http_recovered" && a.message.includes("[EDGE HTTP RECOVERED] wisp.baby")));
});
