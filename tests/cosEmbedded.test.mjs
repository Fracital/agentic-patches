import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const cosEmbedded = require("../patches/antigravity/cosEmbedded.js");

test("getEmbeddedCosStatus starts stopped and never auto-launches on require", () => {
  const status = cosEmbedded.getEmbeddedCosStatus();
  assert.equal(status.started, false);
  assert.equal(status.hasExports, false);
  assert.equal(status.entryPath, null);
  assert.equal(status.startedAt, null);
});

test("stopEmbeddedCos is safe when COS was never started", () => {
  const result = cosEmbedded.stopEmbeddedCos();
  assert.equal(result.ok, true);
  assert.equal(result.stopped, false);
  assert.equal(result.status.started, false);
});

test("createCosElectronShim forces headless BrowserWindow, stubs app lifecycle and Tray", () => {
  const calls = {
    ctorOpts: null,
    winShow: 0,
    winShowInactive: 0,
    winFocus: 0,
    appQuit: 0,
    appExit: 0,
    trayCtor: 0,
  };

  class FakeBrowserWindow {
    static getAllWindows() {
      return [];
    }
    constructor(opts) {
      calls.ctorOpts = opts;
    }
    show() {
      calls.winShow += 1;
    }
    showInactive() {
      calls.winShowInactive += 1;
    }
    focus() {
      calls.winFocus += 1;
    }
  }

  class FakeTray {
    constructor() {
      calls.trayCtor += 1;
      throw new Error("Real Tray should never be constructed");
    }
  }

  const fakeElectron = {
    BrowserWindow: FakeBrowserWindow,
    Tray: FakeTray,
    app: {
      requestSingleInstanceLock: () => false,
      quit: () => {
        calls.appQuit += 1;
      },
      exit: () => {
        calls.appExit += 1;
      },
      getName: () => "Antigravity",
      getPath: (name) => `/real/${name}`,
    },
    sentinel: "preserved",
  };

  const shim = cosEmbedded.createCosElectronShim(fakeElectron);

  assert.equal(shim.sentinel, "preserved");

  const win = new shim.BrowserWindow({ width: 800, height: 600, show: true, skipTaskbar: false });
  assert.equal(calls.ctorOpts.width, 800);
  assert.equal(calls.ctorOpts.height, 600);
  assert.equal(calls.ctorOpts.show, false);
  assert.equal(calls.ctorOpts.skipTaskbar, true);
  assert.deepEqual(shim.BrowserWindow.getAllWindows(), []);

  win.show();
  win.showInactive();
  win.focus();
  assert.equal(calls.winShow, 0);
  assert.equal(calls.winShowInactive, 0);
  assert.equal(calls.winFocus, 0);

  assert.equal(shim.app.requestSingleInstanceLock(), true);
  assert.equal(shim.app.getName(), "chat-on-steroids");
  const expectedUserData =
    process.platform === "win32"
      ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "chat-on-steroids")
      : "/home/dev/.config/chat-on-steroids";
  assert.equal(shim.app.getPath("userData"), expectedUserData);
  assert.equal(shim.app.getPath("temp"), "/real/temp");

  shim.app.quit();
  shim.app.exit(1);
  assert.equal(calls.appQuit, 0);
  assert.equal(calls.appExit, 0);

  assert.doesNotThrow(() => {
    const tray = new shim.Tray("/tmp/icon.png");
    tray.setToolTip("COS");
    tray.setContextMenu({});
    tray.destroy();
    assert.equal(tray.isDestroyed(), false);
  });
  assert.equal(calls.trayCtor, 0);
});
