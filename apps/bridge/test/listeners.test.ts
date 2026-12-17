import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { discover, listeningSockets } from "../src/api/state/listeners.js";

test("Linux TCP tables distinguish LISTEN from connected sockets", () => {
  assert.deepEqual(
    listeningSockets(`
    0: 0100007F:1538 00000000:0000 0A 0:0 0:0 0 1000 0 1234
    1: 0100007F:1538 0100007F:D000 01 0:0 0:0 0 1000 0 1235
    2: 00000000000000000000000001000000:1F90 0:0 0A 0:0 0:0 0 1000 0 1236
  `),
    [
      { address: "127.0.0.1", port: 5432, inode: "1234" },
      { address: "::1", port: 8080, inode: "1236" },
    ],
  );
});

test(
  "discover non-HTTP services without probing or offering HTTP",
  { skip: process.platform !== "linux" },
  async (t) => {
    const socket = "wb-listeners-" + process.pid;
    const terminal = {
      id: "database",
      sessionId: "s1",
      started: true,
      title: "Database",
    };
    const script =
      'process.title="postgres";require("node:net").createServer(()=>process.exit(1)).listen(0,"127.0.0.1")';
    execFileSync("tmux", [
      "-L",
      socket,
      "new-session",
      "-d",
      "-s",
      terminal.id,
      process.execPath,
      "-e",
      script,
    ]);
    t.after(() => {
      execFileSync("tmux", ["-L", socket, "kill-server"]);
    });
    for (let i = 0; i < 30; i++) {
      const rows = await discover(socket, [terminal]);
      if (!rows.length) {
        await delay(50);
        continue;
      }
      assert.equal(rows.length, 1);
      assert.equal(rows[0].processName, "postgres");
      assert.equal(rows[0].canForward, false);
      assert.equal(rows[0].sessionId, "s1");
      assert.deepEqual(
        await discover(socket, [{ ...terminal, id: "another" }]),
        [],
      );
      return;
    }
    assert.fail("No database listener detected");
  },
);
