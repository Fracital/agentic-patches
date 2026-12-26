import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { handleRpcMessage } from "../patches/agent-mail-mcp/server.mjs";

const SAMPLE_GRANT =
  "You may temporarily let your agents build tools to or directly solve the CAPTCHA for as long as your work remains limited to researching your own product (Krunker, FRVR games).";

function makeTempMailState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-mail-mcp-test-"));
  const inbox = path.join(dir, "inbox");
  fs.mkdirSync(inbox, { recursive: true, mode: 0o700 });
  const env = {
    ...process.env,
    AGENT_MAIL_STATE_DIR: dir,
    AGENT_MAIL_INBOX_SOURCE: "local",
  };
  return {
    dir,
    inbox,
    env,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function writeSampleEml(inbox, filename, { messageId, subject, body }) {
  const full = path.join(inbox, filename);
  const raw = [
    "From: scott@cloudflare.com",
    "To: darcy@frvr.com",
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    'Content-Type: text/plain; charset="utf-8"',
    "MIME-Version: 1.0",
    "",
    body,
    "",
  ].join("\r\n");
  fs.writeFileSync(full, raw, { mode: 0o600 });
  return full;
}

test("agent_mail_inbox reads stateDir/inbox and marks replied messages from JSON array authorizations.json", async () => {
  const { dir, inbox, env, cleanup } = makeTempMailState();
  try {
    const repliedId = "<msg-replied@krunknative.local>";
    const unreadId = "<msg-unread@krunknative.local>";
    writeSampleEml(inbox, "1-replied.eml", {
      messageId: repliedId,
      subject: "Re: old thread",
      body: `Hi Darcy,\r\n\r\n${SAMPLE_GRANT}`,
    });
    const unreadPath = writeSampleEml(inbox, "2-unread.eml", {
      messageId: unreadId,
      subject: "Re: KrunkNative research tooling",
      body: `Hi Darcy,\r\n\r\n${SAMPLE_GRANT}`,
    });
    fs.writeFileSync(
      path.join(dir, "authorizations.json"),
      JSON.stringify([{ id: "memo-1", messageId: repliedId }], null, 2)
    );

    const resp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "agent_mail_inbox", arguments: { limit: 10 } } },
      env
    );
    assert.equal(resp.result.isError, false);
    const data = JSON.parse(resp.result.content[0].text);
    assert.equal(data.ok, true);
    assert.equal(data.count, 2);
    const byId = new Map(data.messages.map((m) => [m.message_id, m]));
    assert.equal(byId.get(repliedId).state, "replied");
    assert.equal(byId.get(unreadId).state, "unprocessed");
    assert.equal(byId.get(unreadId).path, unreadPath);

    const unreadResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "agent_mail_inbox", arguments: { limit: 10, unread_only: true } },
      },
      env
    );
    const unreadData = JSON.parse(unreadResp.result.content[0].text);
    assert.equal(unreadData.count, 1);
    assert.equal(unreadData.messages[0].message_id, unreadId);
  } finally {
    cleanup();
  }
});

test("agent_mail_reply dry_run returns ok, verbatim grant, and prompt_sha256", async () => {
  const { inbox, env, cleanup } = makeTempMailState();
  try {
    const file = writeSampleEml(inbox, "scott.eml", {
      messageId: "<msg-dryrun@krunknative.local>",
      subject: "Re: KrunkNative research tooling",
      body: `Hi Darcy,\r\n\r\n${SAMPLE_GRANT}\r\n\r\nThanks,\r\nScott`,
    });

    const resp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "agent_mail_reply", arguments: { path: file, dry_run: true } },
      },
      env
    );
    assert.equal(resp.result.isError, false);
    const data = JSON.parse(resp.result.content[0].text);
    assert.equal(data.ok, true);
    assert.equal(data.dry_run, true);
    assert.equal(data.sent, false);
    assert.equal(data.nothing_sent, true);
    assert.equal(data.grant, SAMPLE_GRANT);
    assert.match(data.prompt_sha256, /^[0-9a-f]{64}$/);
  } finally {
    cleanup();
  }
});
