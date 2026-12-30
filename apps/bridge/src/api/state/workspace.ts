import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseLayout,
  validId,
  pullUrl,
  MAX_TERMINALS,
  type WorkspaceState,
} from "@workbench/protocol";

export interface WorkspaceStore {
  get(): WorkspaceState;
  update(next: WorkspaceState, revise?: boolean): WorkspaceState;
}

export function workspaceStore(
  stateDir: string,
  workspaceDir: string,
): WorkspaceStore {
  const file = resolve(stateDir, "workspace.json");
  const loaded = loadWorkspace(file, workspaceDir);
  let state = loaded?.state ?? createDefaultWorkspace(workspaceDir);
  if (!loaded || loaded.migrated) saveWorkspace(file, state);

  return {
    get: () => state,
    update: (next: WorkspaceState, revise = true) => {
      const updated = {
        ...next,
        sessions: next.sessions.map((s) =>
          s.id === next.selectedSessionId ? { ...s, layout: next.layout } : s,
        ),
        revision: state.revision + (revise ? 1 : 0),
      };
      saveWorkspace(file, updated);
      state = updated;
      return state;
    },
  };
}

function createDefaultWorkspace(workspaceDir: string): WorkspaceState {
  // Reuse the original prototype's tmux session on upgrade.
  const state: WorkspaceState = {
    version: 4,
    sessions: [],
    selectedSessionId: "default",
    revision: 0,
    terminals: [
      {
        id: "terminal",
        title: "Terminal 1",
        started: false,
        sessionId: "default",
      },
    ],
    layout: {
      root: {
        type: "pane",
        id: "terminal",
        view: { kind: "terminal", terminalId: "terminal" },
      },
      activeId: "terminal",
      zoomedId: null,
    },
  };
  state.sessions = [
    {
      id: "default",
      name: "Default",
      directory: workspaceDir,
      pulls: [],
      linkRevision: 0,
      layout: state.layout,
    },
  ];
  return state;
}

function saveWorkspace(file: string, state: WorkspaceState) {
  writeFileSync(file + ".tmp", JSON.stringify(state) + "\n", { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

function loadWorkspace(file: string, workspaceDir: string) {
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }

  const stored = JSON.parse(content) as WorkspaceState;
  if (
    ![1, 2, 3, 4].includes(stored.version) ||
    !Number.isSafeInteger(stored.revision) ||
    stored.revision < 0 ||
    !Array.isArray(stored.terminals) ||
    stored.terminals.length > MAX_TERMINALS ||
    stored.terminals.some(
      (t) =>
        !validId(t.id) ||
        typeof t.title !== "string" ||
        t.title.length > 80 ||
        typeof t.started !== "boolean",
    ) ||
    new Set(stored.terminals.map((t) => t.id)).size !== stored.terminals.length
  )
    throw new Error("Invalid workspace metadata");
  const layout = parseLayout(stored.layout, stored.terminals);
  if (!layout) throw new Error("Invalid workspace layout");
  // Upgrade the original single-workspace state without replacing its terminals.
  if ((stored.version as number) === 1 && !stored.sessions) {
    stored.sessions = [
      {
        id: "default",
        name: "Default",
        directory: workspaceDir,
        pulls: [],
        linkRevision: 0,
        layout,
      },
    ];
    stored.selectedSessionId = "default";
    stored.terminals = stored.terminals.map((t) => ({
      ...t,
      sessionId: "default",
    }));
  }
  if (stored.version < 3 && Array.isArray(stored.sessions))
    stored.sessions = stored.sessions.map((s) => ({
      ...s,
      pulls: [],
      linkRevision: 0,
    }));
  if (
    (stored.recentDirectories !== undefined &&
      (!Array.isArray(stored.recentDirectories) ||
        stored.recentDirectories.length > 10 ||
        stored.recentDirectories.some(
          (path) => typeof path !== "string" || !path.startsWith("/"),
        ))) ||
    !Array.isArray(stored.sessions) ||
    stored.sessions.length > 64 ||
    new Set(stored.sessions.map((s) => s.id)).size !== stored.sessions.length ||
    stored.sessions.some(
      (s) =>
        !validId(s.id) ||
        !Number.isSafeInteger(s.linkRevision) ||
        s.linkRevision < 0 ||
        !Array.isArray(s.pulls) ||
        s.pulls.length > 32 ||
        (s.suppressedPulls !== undefined &&
          (!Array.isArray(s.suppressedPulls) ||
            s.suppressedPulls.some(
              (url) => pullUrl(url)?.url !== url || s.pulls.includes(url),
            ))) ||
        new Set(s.pulls).size !== s.pulls.length ||
        s.pulls.some((url) => pullUrl(url)?.url !== url) ||
        (s.name !== undefined &&
          (typeof s.name !== "string" ||
            !s.name.trim() ||
            s.name.length > 80)) ||
        typeof s.directory !== "string" ||
        !s.directory.startsWith("/") ||
        !parseLayout(
          s.layout,
          stored.terminals.filter((t) => t.sessionId === s.id),
        ),
    ) ||
    stored.terminals.some(
      (t) => !stored.sessions.some((s) => s.id === t.sessionId),
    ) ||
    (stored.selectedSessionId !== null &&
      !stored.sessions.some((s) => s.id === stored.selectedSessionId))
  )
    throw new Error("Invalid work sessions");
  // Previously archived sessions stay available with all their resources.
  for (const session of stored.sessions) {
    if ("archived" in session) delete session.archived;
  }
  stored.sessions = stored.sessions.map((s) => ({
    ...s,
    layout: parseLayout(
      s.layout,
      stored.terminals.filter((t) => t.sessionId === s.id),
    )!,
  }));
  const selected = stored.sessions.find(
    (s) => s.id === stored.selectedSessionId,
  );
  if (
    JSON.stringify(
      selected?.layout ?? { root: null, activeId: null, zoomedId: null },
    ) !== JSON.stringify(layout)
  )
    throw new Error("Invalid selected layout");
  const state: WorkspaceState = { ...stored, version: 4, layout };
  return { state, migrated: stored.version !== 4 };
}

export function rememberDirectory(state: WorkspaceState, directory: string) {
  return [
    directory,
    ...(state.recentDirectories ?? []).filter((path) => path !== directory),
  ].slice(0, 10);
}
