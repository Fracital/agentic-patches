// agent-mail sink: a real SMTP server bound to 127.0.0.1 that accepts messages
// and writes them to disk.
//
// It exists so the outbound path can be proven for real (transport, DKIM
// signature, headers, threading headers, closing block composition) without a
// single byte leaving the box. It is a test fixture, not part of the product
// path: the responder and the mail tools never import it.
//
//   node tools/agent-mail-sink.mjs --port 2525 --dir /tmp/agent-mail-sink

import fs from "node:fs";
import net from "node:net";
import path from "node:path";

function argValue(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const PORT = Number(argValue("port", 2525));
const HOST = argValue("host", "127.0.0.1");
const OUT_DIR = argValue("dir", "/tmp/agent-mail-sink");

fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });

const server = net.createServer((socket) => {
  let buffer = "";
  let inData = false;
  let dataLines = [];
  let helo = "";
  let mailFrom = "";
  let rcptTo = [];

  const write = (line) => {
    socket.write(`${line}\r\n`);
  };

  write("220 agent-mail-sink ESMTP ready");

  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);

      if (inData) {
        if (line === ".") {
          inData = false;
          const raw = dataLines.join("\r\n");
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          const file = path.join(OUT_DIR, `${stamp}-${Math.random().toString(36).slice(2, 8)}.eml`);
          const meta = {
            helo,
            mailFrom,
            rcptTo,
            receivedAt: new Date().toISOString(),
            file,
          };
          fs.writeFileSync(file, raw, { mode: 0o600 });
          fs.writeFileSync(`${file}.json`, JSON.stringify(meta, null, 2), { mode: 0o600 });
          dataLines = [];
          mailFrom = "";
          rcptTo = [];
          write("250 2.0.0 Ok: queued by agent-mail-sink");
        } else {
          dataLines.push(line.startsWith("..") ? line.slice(1) : line);
        }
        continue;
      }

      const upper = line.toUpperCase();
      if (upper.startsWith("EHLO")) {
        helo = line.slice(5).trim();
        write("250-agent-mail-sink");
        write("250-SIZE 10485760");
        write("250 8BITMIME");
      } else if (upper.startsWith("HELO")) {
        helo = line.slice(4).trim();
        write("250 agent-mail-sink");
      } else if (upper.startsWith("MAIL FROM")) {
        mailFrom = line.slice(line.indexOf(":") + 1).trim().replace(/[<>]/g, "");
        write("250 2.1.0 Ok");
      } else if (upper.startsWith("RCPT TO")) {
        rcptTo.push(line.slice(line.indexOf(":") + 1).trim().replace(/[<>]/g, ""));
        write("250 2.1.5 Ok");
      } else if (upper === "DATA") {
        inData = true;
        write("354 End data with <CR><LF>.<CR><LF>");
      } else if (upper === "RSET") {
        mailFrom = "";
        rcptTo = [];
        write("250 2.0.0 Ok");
      } else if (upper === "NOOP") {
        write("250 2.0.0 Ok");
      } else if (upper === "QUIT") {
        write("221 2.0.0 Bye");
        socket.end();
        return;
      } else {
        write("502 5.5.2 Command not recognized");
      }
    }
  });

  socket.on("error", () => {});
});

server.listen(PORT, HOST, () => {
  console.log(`agent-mail-sink listening on ${HOST}:${PORT}, writing to ${OUT_DIR}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
