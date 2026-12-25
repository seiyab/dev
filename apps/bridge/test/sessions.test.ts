import { execFileSync } from "node:child_process";
import { createServer as httpServer } from "node:http";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkspaceState } from "@workbench/protocol";
import { workspaceStore } from "#src/api/state/workspace.js";
import { startBridge } from "#src/api/server.js";

test("legacy workspace migration preserves terminal identities, layout, and revision", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-migrate-"));
  try {
    const layout = {
      root: {
        type: "pane",
        id: "legacy",
        view: { kind: "terminal", terminalId: "legacy" },
      },
      activeId: "legacy",
      zoomedId: null,
    };
    writeFileSync(
      join(dir, "workspace.json"),
      JSON.stringify({
        version: 1,
        revision: 17,
        terminals: [{ id: "legacy", title: "Existing", started: true }],
        layout: { ...layout, root: { type: "terminal", id: "legacy" } },
      }),
    );
    const state = workspaceStore(dir, dir).get();
    assert.equal(state.version, 4);
    assert.equal(state.revision, 17);
    assert.equal(state.selectedSessionId, "default");
    assert.deepEqual(state.layout, layout);
    assert.deepEqual(state.sessions, [
      {
        id: "default",
        name: "Default",
        directory: dir,
        pulls: [],
        linkRevision: 0,
        layout,
      },
    ]);
    assert.deepEqual(state.terminals, [
      { id: "legacy", title: "Existing", started: true, sessionId: "default" },
    ]);
    assert.deepEqual(workspaceStore(dir, dir).get(), state);
    assert.equal(
      JSON.parse(readFileSync(join(dir, "workspace.json"), "utf8")).version,
      4,
    );
    const malformed = {
      ...state,
      terminals: [{ ...state.terminals[0], sessionId: "missing" }],
    };
    writeFileSync(join(dir, "workspace.json"), JSON.stringify(malformed));
    assert.throws(() => workspaceStore(dir, dir), /Invalid work sessions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("session APIs validate directories, ownership, revisions, and durable selection", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-sessions-"));
  const root = join(dir, "projects");
  mkdirSync(join(root, "project"), { recursive: true });
  symlinkSync(dir, join(root, "escape"));
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const config = {
    hostname: "127.0.0.1",
    port,
    origin: `http://127.0.0.1:${port}`,
    stateDir: dir,
    workspaceDir: root,
    webRoot: dir,
    shell: "/bin/bash",
    tmuxSocket: `wb-sessions-${process.pid}`,
  };
  const bridge = startBridge(config);
  await once(bridge.server, "listening");
  const origin = `http://127.0.0.1:${(bridge.server.address() as { port: number }).port}`;
  let cookie = "";
  async function api(path: string, method = "GET", body?: unknown) {
    return fetch(origin + "/api/" + path, {
      method,
      headers: {
        Origin: config.origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  try {
    const login = await api("auth/login", "POST", {
      key: readFileSync(join(dir, "access-key"), "utf8").trim(),
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie")!.split(";")[0];
    let state: WorkspaceState = await (await api("workspace")).json();
    const broker = httpServer((req, res) => {
      assert.equal(req.url, "/v1/repos/demo/repo/pulls/42");
      res.end(
        JSON.stringify({
          title: "Fix",
          state: "open",
          review: "approved",
          checks: "passed",
          headOid: "a".repeat(40),
        }),
      );
    }).listen(0, "127.0.0.1");
    await once(broker, "listening");
    const env = { ...process.env };
    try {
      process.env.BOX_BROKER_URL =
        "http://127.0.0.1:" + (broker.address() as { port: number }).port;
      process.env.BOX_CAPABILITY_FILE = join(dir, "capability");
      writeFileSync(process.env.BOX_CAPABILITY_FILE, "a".repeat(64));
      const url = "https://github.com/demo/repo/pull/42";
      const path = "sessions/default/pulls";
      const link = (linkRevision: number, input = url) =>
        api(path, "POST", { url: input, linkRevision });
      const unlink = (linkRevision: number) =>
        api(path + "/demo/repo/42", "DELETE", { linkRevision });
      assert.equal(
        (await api(path + "/demo/repo/0", "DELETE", { linkRevision: 0 }))
          .status,
        400,
      );
      assert.equal(
        (await api(path, "POST", { url, revision: state.revision })).status,
        400,
      );
      assert.equal((await link(0, url + "/files")).status, 400);
      state = await (await link(0, url.replace("demo", "Demo"))).json();
      assert.deepEqual(workspaceStore(dir, root).get().sessions[0].pulls, [
        url,
      ]);
      assert.equal(
        (await (await api("resources/pulls")).json()).observations[url].value
          .title,
        "Fix",
      );
      assert.equal((await unlink(0)).status, 409);
      assert.equal((await (await link(1)).json()).revision, state.revision);
      state = await (await unlink(1)).json();
      assert.deepEqual(state.sessions[0].pulls, []);
      assert.equal(state.sessions[0].linkRevision, 2);
      assert.deepEqual(await (await unlink(2)).json(), state);
    } finally {
      broker.close();
      process.env = env;
    }
    for (const directory of [
      "..",
      "escape",
      "missing",
      "project/missing",
      "/tmp",
    ]) {
      assert.equal(
        (
          await api("sessions", "POST", {
            name: "Invalid",
            directory,
            revision: state.revision,
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (
        await api("sessions", "POST", {
          name: "",
          directory: ".",
          revision: state.revision,
        })
      ).status,
      400,
    );
    const created = await api("sessions", "POST", {
      directory: "project",
      revision: state.revision,
    });
    assert.equal(created.status, 201);
    state = await created.json();
    const id = state.selectedSessionId!;
    assert.equal(state.sessions.find((s) => s.id === id)?.name, undefined);
    symlinkSync(join(root, "project"), join(root, "alias"));
    const duplicate = await api("sessions", "POST", {
      directory: "alias",
      revision: state.revision,
    });
    assert.equal(duplicate.status, 200);
    state = await duplicate.json();
    assert.equal(state.selectedSessionId, id);
    assert.equal(state.sessions.length, 2);
    assert.equal(state.terminals.length, 2);
    assert.deepEqual(
      await (await api("workspace/directories?q=escape/")).json(),
      [],
    );
    assert.deepEqual(await (await api("workspace/directories?q=proj")).json(), [
      {
        directory: join(root, "project"),
        path: "project",
        open: true,
        recent: false,
      },
    ]);
    assert.equal(
      state.sessions.find((s) => s.id === id)?.directory,
      join(root, "project"),
    );
    const pane = state.layout.root;
    assert.ok(pane?.type === "pane");
    assert.equal(pane.id, state.layout.activeId);
    assert.notEqual(pane.id, pane.view.terminalId);
    assert.equal(
      state.terminals.find((t) => t.id === pane.view.terminalId)?.sessionId,
      id,
    );
    const project = join(root, "project");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    const refs = () => api("sessions/branches?id=" + id).then((r) => r.json());
    assert.deepEqual(await refs(), { [project]: "main" });
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "--allow-empty",
      "-qm",
      "Initial",
    );
    git("switch", "-q", "--detach");
    assert.deepEqual(await refs(), {
      [project]: git("rev-parse", "--short", "HEAD"),
    });
    assert.equal(
      (
        await api("layout", "PUT", {
          revision: state.revision,
          sessionId: id,
          layout: {
            root: { type: "terminal", id: "terminal" },
            activeId: "terminal",
            zoomedId: null,
          },
        })
      ).status,
      400,
    );
    assert.equal(
      (await api("terminals", "POST", { sessionId: "default" })).status,
      409,
    );
    assert.equal(
      (
        await api("sessions/default/select", "POST", {
          revision: state.revision - 1,
        })
      ).status,
      409,
    );
    const revision = state.revision;
    assert.equal(
      (await api("sessions/" + id, "DELETE", { revision: revision - 1 }))
        .status,
      409,
    );
    assert.equal(
      (await api("sessions/missing/select", "POST", { revision })).status,
      404,
    );
    assert.equal(
      (await api("sessions/missing", "DELETE", { revision })).status,
      404,
    );
    assert.equal(
      (
        await api("sessions", "POST", {
          action: "rename",
          id,
          name: "Old client",
          revision,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await api("sessions/default/select", "POST", {
          revision,
          terminalId: pane.view.terminalId,
        })
      ).status,
      409,
    );
    assert.deepEqual(await (await api("workspace")).json(), state);
    // A pane belonging to any session protects its terminal, even when that session is inactive.
    assert.equal((await api("terminals/terminal", "DELETE")).status, 409);
    writeFileSync(
      join(dir, "workspace.json"),
      JSON.stringify({
        ...state,
        sessions: state.sessions.map((s) => ({ ...s, archived: s.id !== id })),
      }),
    );
    assert.deepEqual(workspaceStore(dir, root).get(), state);
    state = await (
      await api("sessions/" + id, "DELETE", {
        revision: state.revision,
      })
    ).json();
    assert.equal(state.selectedSessionId, "default");
    assert.equal(state.sessions.length, 1);
    assert.equal(state.terminals.length, 1);
    assert.deepEqual(workspaceStore(dir, root).get().recentDirectories, [
      join(root, "project"),
    ]);
    const recent = await (await api("workspace/directories")).json();
    assert.equal(recent[0].recent, true);
    assert.equal(recent[0].open, false);
    assert.equal(recent[0].path, "project");
  } finally {
    await bridge.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v2 sessions migrate without links and reject invalid saved PRs", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-pulls-"));
  try {
    const state = workspaceStore(dir, dir).get();
    const file = join(dir, "workspace.json");
    writeFileSync(
      file,
      JSON.stringify({
        ...state,
        version: 2,
        sessions: state.sessions.map((s) => ({
          ...s,
          pulls: undefined,
          linkRevision: undefined,
        })),
      }),
    );
    assert.deepEqual(workspaceStore(dir, dir).get(), state);
    state.sessions[0].pulls = ["https://example.org/demo/repo/pull/42"];
    writeFileSync(file, JSON.stringify(state));
    assert.throws(() => workspaceStore(dir, dir), /Invalid work sessions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
