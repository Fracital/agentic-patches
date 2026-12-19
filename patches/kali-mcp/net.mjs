import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

export function resolveProxyUrl(targetUrl, env = process.env) {
  let protocol = "https:";
  try {
    protocol = new URL(targetUrl).protocol;
  } catch {
    protocol = "https:";
  }
  const candidates =
    protocol === "http:"
      ? [env.HTTP_PROXY, env.http_proxy, env.ALL_PROXY, env.all_proxy]
      : [env.HTTPS_PROXY, env.https_proxy, env.ALL_PROXY, env.all_proxy];
  for (const c of candidates) {
    if (c && String(c).trim()) {
      return String(c).trim();
    }
  }
  return null;
}

export function resolveSocksProxyUrl(env = process.env) {
  const candidates = [env.ALL_PROXY, env.all_proxy, env.HTTPS_PROXY, env.https_proxy];
  for (const c of candidates) {
    if (c && /^socks5h?:\/\//i.test(String(c).trim())) {
      return String(c).trim();
    }
  }
  return null;
}

function readExact(socket, count, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("SOCKS5 handshake timed out"));
    }, timeoutMs);

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= count) {
        cleanup();
        const result = buf.subarray(0, count);
        const rest = buf.subarray(count);
        if (rest.length > 0) socket.unshift(rest);
        resolve(result);
      }
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("SOCKS5 connection closed during handshake"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };

    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
  });
}

export async function connectViaSocks5(proxyUrlStr, targetHost, targetPort, timeoutMs = 10000) {
  const parsed = new URL(proxyUrlStr);
  const proxyHost = parsed.hostname;
  const proxyPort = Number(parsed.port || 1080);

  const socket = await new Promise((resolve, reject) => {
    const sock = net.connect({ host: proxyHost, port: proxyPort });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`Timed out connecting to SOCKS5 proxy ${proxyHost}:${proxyPort}`));
    }, timeoutMs);
    sock.once("connect", () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  try {
    // Greeting: VER=5, NMETHODS=1, METHOD=0 (no auth)
    socket.write(Buffer.from([0x05, 0x01, 0x00]));
    const greet = await readExact(socket, 2, timeoutMs);
    if (greet[0] !== 0x05 || greet[1] !== 0x00) {
      throw new Error(`SOCKS5 proxy rejected no-auth method (reply ${greet[0]}, ${greet[1]})`);
    }

    // CONNECT request using domain ATYP=0x03 (supports socks5h remote DNS)
    const hostBuf = Buffer.from(targetHost, "utf8");
    if (hostBuf.length > 255) {
      throw new Error("Target hostname exceeds SOCKS5 maximum length");
    }
    const reqBuf = Buffer.alloc(4 + 1 + hostBuf.length + 2);
    reqBuf[0] = 0x05; // VER
    reqBuf[1] = 0x01; // CMD=CONNECT
    reqBuf[2] = 0x00; // RSV
    reqBuf[3] = 0x03; // ATYP=DOMAINNAME
    reqBuf[4] = hostBuf.length;
    hostBuf.copy(reqBuf, 5);
    reqBuf.writeUInt16BE(targetPort, 5 + hostBuf.length);
    socket.write(reqBuf);

    const head = await readExact(socket, 4, timeoutMs);
    if (head[0] !== 0x05 || head[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT failed with reply code 0x${head[1].toString(16)}`);
    }
    const atyp = head[3];
    if (atyp === 0x01) {
      await readExact(socket, 6, timeoutMs); // 4 IPv4 + 2 port
    } else if (atyp === 0x04) {
      await readExact(socket, 18, timeoutMs); // 16 IPv6 + 2 port
    } else if (atyp === 0x03) {
      const lenBuf = await readExact(socket, 1, timeoutMs);
      await readExact(socket, lenBuf[0] + 2, timeoutMs);
    } else {
      throw new Error(`Unsupported SOCKS5 ATYP 0x${atyp.toString(16)}`);
    }
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

export async function connectViaHttpProxy(proxyUrlStr, targetHost, targetPort, timeoutMs = 10000) {
  const parsed = new URL(proxyUrlStr);
  const proxyHost = parsed.hostname;
  const proxyPort = Number(parsed.port || 8080);

  return new Promise((resolve, reject) => {
    const req = http.request({
      host: proxyHost,
      port: proxyPort,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      timeout: timeoutMs,
      headers: {
        Host: `${targetHost}:${targetPort}`,
      },
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`HTTP proxy CONNECT failed with status ${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.once("timeout", () => {
      req.destroy(new Error("HTTP proxy CONNECT timed out"));
    });
    req.once("error", reject);
    req.end();
  });
}

export async function connectTcp(host, port, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5000;
  const env = options.env || process.env;
  const socksUrl = options.useProxy === false ? null : resolveSocksProxyUrl(env);
  if (socksUrl) {
    return connectViaSocks5(socksUrl, host, port, timeoutMs);
  }
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`TCP connect timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    sock.once("connect", () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function proxiedHttpRequest(targetUrl, init = {}, proxyUrlStr, timeoutMs = 15000) {
  const u = new URL(targetUrl);
  const isHttps = u.protocol === "https:";
  const targetPort = Number(u.port || (isHttps ? 443 : 80));
  const isSocks = /^socks5h?:\/\//i.test(proxyUrlStr);

  let rawSocket;
  if (isSocks) {
    rawSocket = await connectViaSocks5(proxyUrlStr, u.hostname, targetPort, timeoutMs);
  } else {
    rawSocket = await connectViaHttpProxy(proxyUrlStr, u.hostname, targetPort, timeoutMs);
  }

  const transportSocket = isHttps
    ? tls.connect({
        socket: rawSocket,
        servername: u.hostname,
      })
    : rawSocket;

  const agent = new (isHttps ? https.Agent : http.Agent)({ keepAlive: false });
  agent.createConnection = () => transportSocket;

  return new Promise((resolve, reject) => {
    const req = (isHttps ? https : http).request(
      {
        hostname: u.hostname,
        port: targetPort,
        path: `${u.pathname}${u.search}`,
        method: init.method || "GET",
        headers: init.headers || {},
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const bodyBuf = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) headers.append(k, item);
            } else if (v !== undefined) {
              headers.set(k, String(v));
            }
          }
          const status = res.statusCode || 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage || "",
            headers,
            url: targetUrl,
            text: async () => bodyBuf.toString("utf8"),
            json: async () => JSON.parse(bodyBuf.toString("utf8")),
          });
        });
      }
    );
    req.once("timeout", () => {
      req.destroy(new Error(`Proxied HTTP request timed out after ${timeoutMs}ms`));
    });
    req.once("error", reject);
    if (init.body) {
      req.write(init.body);
    }
    req.end();
  });
}

export async function proxyFetch(url, init = {}, options = {}) {
  const timeoutMs = options.timeoutMs ?? 15000;
  if (typeof options.fetchImpl === "function") {
    return options.fetchImpl(url, init);
  }
  const env = options.env || process.env;
  const proxyUrl = resolveProxyUrl(url, env);
  if (proxyUrl) {
    return proxiedHttpRequest(url, init, proxyUrl, timeoutMs);
  }
  const fetchInit = {
    ...init,
    signal: init.signal || AbortSignal.timeout(timeoutMs),
  };
  return globalThis.fetch(url, fetchInit);
}
