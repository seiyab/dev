import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const entry = "apps/git-broker/dist/index.js";
const probe = "apps/git-broker/dist/healthcheck.js";

test(
  "broker waits for initial provisioning and then serves health checks",
  { timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "broker-start-"));
    const policy = join(dir, "policy.json");
    const child = spawn(process.execPath, [entry, policy, "--wait-for-policy"]);
    const lines = createInterface({ input: child.stdout });
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, "exit");
      }
      await rm(dir, { recursive: true, force: true });
    });
    assert.match(
      (await once(lines, "line"))[0],
      /Waiting for broker provisioning/,
    );
    await exec(process.execPath, [probe, "3180", policy]);
    await writeFile(
      policy,
      JSON.stringify({
        port: 0,
        stateDir: dir,
        allowedHost: "git-broker:3180",
        repositories: [],
        boxes: [],
      }),
    );
    const [message] = await once(lines, "line");
    const port = new URL(message.split(" ").at(-1)).port;
    await exec(process.execPath, [probe, port, policy]);
  },
);

test("waiting for provisioning does not mask invalid policies", async () => {
  await assert.rejects(
    exec(process.execPath, [entry, "package.json", "--wait-for-policy"]),
    /Invalid broker configuration/,
  );
});
