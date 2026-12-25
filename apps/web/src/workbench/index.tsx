import { StatusBar, type WorkbenchMode } from "./status-bar.js";
import { usePullObservations } from "#src/pulls.js";
import { Resources } from "#src/resources.js";
import { ecq } from "@seiyab/ecq";
import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import {
  queries,
  createTerminalMutationOptions,
  deleteTerminalMutationOptions,
  saveLayoutMutationOptions,
  unlinkSessionPullMutationOptions,
  createSessionMutationOptions,
  selectSessionMutationOptions,
  deleteSessionMutationOptions,
} from "#src/api.js";
import {
  SessionDialog,
  type SessionDialogInitialView,
} from "#src/session-dialog.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "preact/hooks";
import {
  MAX_PANES,
  paneIds,
  createPane,
  terminalPane,
  type ViewSpec,
  parseLayout,
  replace,
  split,
  type Direction,
  type Layout,
  type TerminalResource,
  type WorkspaceState,
} from "@workbench/protocol";
import { PaneCanvas } from "./pane-canvas.js";
import { EmptyWorkspace, LoadingWorkspace } from "./empty-workspace.js";
import type { ViewHandle } from "./views.js";
import { neighbor, resizePane } from "#src/layout.js";

import { CommandPicker, type Command } from "./command-picker.js";
import { DetachedTerminalPicker } from "./detached-terminal-picker.js";

import { ViewPicker } from "./view-picker.js";

type DialogState =
  | { kind: "views"; axis: "x" | "y" }
  | { kind: "resources" }
  | { kind: "terminals" }
  | { kind: "commands" }
  | { kind: "sessions"; initialView: SessionDialogInitialView };

export function Workbench({ onAuthRequired }: { onAuthRequired: () => void }) {
  const workspace = useQuery(queries.workspace.get());
  if (!workspace.data) {
    return <p role="status">Loading workspace… {workspace.error?.message}</p>;
  }
  // Initialize the editable draft once; picker refreshes must not replace it.
  return (
    <LoadedWorkbench
      key={workspace.data.selectedSessionId ?? "no-session"}
      initialState={workspace.data}
      onAuthRequired={onAuthRequired}
      resources={workspace.data.terminals.filter(
        (t) => t.sessionId === workspace.data.selectedSessionId,
      )}
    />
  );
}

function LoadedWorkbench({
  initialState,
  resources,
  onAuthRequired,
}: {
  initialState: WorkspaceState;
  resources: TerminalResource[];
  onAuthRequired: () => void;
}) {
  const queryClient = useQueryClient();
  const [layout, setLayout] = useState<Layout | null>(initialState.layout);
  const layoutRef = useRef<Layout | null>(initialState.layout);
  const revision = useRef(initialState.revision);
  const queue = useRef(Promise.resolve());
  const blocked = useRef(false);
  const busy = useRef(false);
  const changingSession = useRef(false);
  const handles = useRef(new Map<string, ViewHandle>());
  const [mode, setMode] = useState<WorkbenchMode>("normal");
  const modeRef = useRef(mode);
  const [connectionLabel, setConnectionLabel] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  const alive = useRef(true);

  const changeMode = useCallback((next: typeof mode) => {
    if (next === "prefix" && !blocked.current) setNotice("");
    modeRef.current = next;
    setMode(next);
  }, []);
  function currentResources() {
    // Mutation continuations can run before the query observer rerenders.
    return (
      queryClient
        .getQueryData<WorkspaceState>(queries.workspace.get().queryKey)
        ?.terminals.filter(
          (t) => t.sessionId === initialState.selectedSessionId,
        ) ?? []
    );
  }
  const saveLayout = useMutation(saveLayoutMutationOptions);
  const createTerminal = useMutation(createTerminalMutationOptions);
  const createSession = useMutation(createSessionMutationOptions);
  const selectSession = useMutation(selectSessionMutationOptions);
  const deleteSession = useMutation(deleteSessionMutationOptions);
  const unlinkPull = useMutation(unlinkSessionPullMutationOptions);
  const deleteTerminal = useMutation(deleteTerminalMutationOptions);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function commit(next: Layout) {
    if (
      blocked.current ||
      changingSession.current ||
      !parseLayout(next, currentResources())
    )
      return;
    layoutRef.current = next;
    setLayout(next);
    setNotice("");
    setPending((n) => n + 1);
    queue.current = queue.current
      .then(async () => {
        if (blocked.current) return;
        const state = await saveLayout.mutateAsync({
          layout: next,
          revision: revision.current,
          sessionId: initialState.selectedSessionId,
        });
        revision.current = state.revision;
      })
      .catch((error: Error) => {
        blocked.current = true;
        setNotice(
          `Layout not saved: ${error.message} Reload before making more layout changes.`,
        );
      })
      .finally(() => {
        if (alive.current) setPending((n) => n - 1);
      });
  }
  function focus(id: string) {
    const current = layoutRef.current;
    if (current && id !== current.activeId) {
      const next = {
        ...current,
        activeId: id,
        zoomedId: current.zoomedId ? id : null,
      };
      if (blocked.current) {
        layoutRef.current = next;
        setLayout(next);
      } else commit(next);
    }
  }
  function focusView() {
    const id = layoutRef.current?.activeId;
    if (id) handles.current.get(id)?.focus();
  }
  function closeDialog() {
    setDialog(null);
    requestAnimationFrame(focusView);
  }
  function openDialog(next: DialogState) {
    if (!blocked.current) setNotice("");
    setDialog(next);
    changeMode("normal");
    if (next.kind === "terminals")
      void queryClient
        .invalidateQueries(
          { queryKey: ecq.keyOf(queries.workspace.get) },
          { throwOnError: true },
        )
        .catch((error: Error) => {
          setNotice(error.message);
        });
  }
  function showSessions() {
    openDialog({ kind: "sessions", initialView: "sessions" });
  }
  function insert(view: ViewSpec, axis: "x" | "y") {
    const current = layoutRef.current;
    if (
      !current ||
      paneIds(current.root).length >= MAX_PANES ||
      blocked.current
    )
      return;
    const pane = createPane(view);
    const next = {
      root: split(current.root, current.activeId, pane, axis),
      activeId: pane.id,
      zoomedId: null,
    };
    if (!parseLayout(next, currentResources())) {
      setNotice(
        "Layout nesting limit reached. The terminal is available in the detached picker.",
      );
      return;
    }
    commit(next);
  }
  async function newPane(axis: "x" | "y", kind?: ViewSpec["kind"]) {
    const current = layoutRef.current;
    if (
      !current ||
      !initialState.selectedSessionId ||
      busy.current ||
      blocked.current
    )
      return;
    if (paneIds(current.root).length >= MAX_PANES) {
      setNotice(`A layout supports up to ${MAX_PANES} panes.`);
      return;
    }
    if (!kind) return openDialog({ kind: "views", axis });
    if (kind !== "terminal") return;
    busy.current = true;
    try {
      const terminal = await createTerminal.mutateAsync(
        initialState.selectedSessionId,
      );
      insert({ kind: "terminal", terminalId: terminal.id }, axis);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      busy.current = false;
    }
  }
  function closePane(id: string) {
    const current = layoutRef.current;
    if (!current) return;
    const root = replace(current.root, id, null);
    const ids = paneIds(root);
    const activeId = ids.includes(current.activeId!)
      ? current.activeId
      : (ids[0] ?? null);
    commit({
      root,
      activeId,
      zoomedId: current.zoomedId === id ? null : current.zoomedId,
    });
  }
  async function terminate(id: string) {
    try {
      await queue.current;
      await deleteTerminal.mutateAsync(id);
    } catch (error) {
      setNotice((error as Error).message);
    }
  }
  async function sessionAction(
    run: (revision: number) => Promise<WorkspaceState>,
    restoreLayout = false,
  ) {
    if (busy.current || blocked.current) return false;
    busy.current = true;
    changingSession.current = true;
    try {
      await queue.current;
      if (blocked.current) return false;
      const state = await run(revision.current);
      revision.current = state.revision;
      if (
        restoreLayout &&
        state.selectedSessionId === initialState.selectedSessionId
      ) {
        layoutRef.current = state.layout;
        setLayout(state.layout);
      }
      return true;
    } catch (error) {
      setNotice((error as Error).message);
      return false;
    } finally {
      busy.current = false;
      changingSession.current = false;
    }
  }
  function move(direction: Direction) {
    const current = layoutRef.current;
    if (!current?.activeId) return;
    const id = neighbor(current.root, current.activeId, direction);
    if (id) {
      focus(id);
      requestAnimationFrame(() => handles.current.get(id)?.focus());
    }
  }
  function resize(direction: Direction) {
    const current = layoutRef.current;
    if (!current?.activeId) return;
    const root = resizePane(current.root, current.activeId, direction);
    if (root !== current.root) commit({ ...current, root });
  }
  function zoom() {
    const current = layoutRef.current;
    if (current?.activeId) {
      commit({
        ...current,
        zoomedId: current.zoomedId ? null : current.activeId,
      });
    }
  }
  const observations = usePullObservations();
  const session = initialState.sessions.find(
    (s) => s.id === initialState.selectedSessionId,
  );
  const branches = useQuery({
    ...queries.sessions.branches({
      query: { id: dialog?.kind === "sessions" ? "" : (session?.id ?? "") },
    }),
    enabled: !!session || dialog?.kind === "sessions",
    refetchInterval: 3000,
  });
  const commands: Command[] = [
    {
      id: "resources",
      label: "Resource Inspector",
      key: "i",
      run: () => openDialog({ kind: "resources" }),
    },
    {
      id: "sessions",
      label: "Switch / manage sessions",
      key: "s",
      run: showSessions,
    },
    {
      id: "create-session",
      label: "Create session",
      key: "n",
      run: () =>
        openDialog({ kind: "sessions", initialView: "create-session" }),
    },
    {
      id: "split-x",
      label: "Split left / right",
      key: "%",
      run: () => {
        newPane("x");
      },
    },
    {
      id: "split-y",
      label: "Split top / bottom",
      key: '"',
      run: () => {
        newPane("y");
      },
    },
    ...(["h", "j", "k", "l"] as Direction[]).map((direction) => ({
      id: `focus-${direction}`,
      label: `Focus ${{ h: "left", j: "down", k: "up", l: "right" }[direction]}`,
      key: direction,
      run: () => move(direction),
    })),
    ...(["h", "j", "k", "l"] as Direction[]).map((direction) => ({
      id: `resize-${direction}`,
      label: `Resize ${{ h: "left", j: "down", k: "up", l: "right" }[direction]}`,
      key: direction.toUpperCase(),
      run: () => {
        resize(direction);
        changeMode("resize");
      },
    })),
    {
      id: "history",
      label: "Open tmux pane history",
      key: "[",
      run: () => {
        const id = layoutRef.current?.activeId;
        if (id) handles.current.get(id)?.terminal?.copyMode();
      },
    },
    { id: "zoom", label: "Toggle pane zoom", key: "z", run: zoom },
    ...(layout?.activeId && connectionLabel
      ? [
          {
            id: "connection",
            label: connectionLabel,
            key: "",
            run: () => {
              const id = layoutRef.current?.activeId;
              if (id) handles.current.get(id)?.terminal?.connectionAction.run();
            },
          },
        ]
      : []),
    {
      id: "close",
      label: "Close pane (keep terminal)",
      key: "x",
      run: () => {
        const id = layoutRef.current?.activeId;
        if (id) closePane(id);
      },
    },
    {
      id: "terminals",
      label: "Reopen detached terminal",
      key: "d",
      run: () => openDialog({ kind: "terminals" }),
    },
    {
      id: "commands",
      label: "Command palette / binding help",
      key: "p / ?",
      run: () => openDialog({ kind: "commands" }),
    },
    {
      id: "literal",
      label: "Send literal Ctrl-g",
      key: "Ctrl-g",
      run: () => {
        const id = layoutRef.current?.activeId;
        if (id) handles.current.get(id)?.terminal?.literalPrefix();
      },
    },
  ];
  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  useLayoutEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.isComposing || dialogRef.current) return;
      const prefix =
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        event.key.toLowerCase() === "g";
      if (modeRef.current === "normal" && !prefix) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (prefix) {
        if (event.repeat) return;
        if (modeRef.current === "prefix") {
          changeMode("normal");
          commandsRef.current.find((c) => c.id === "literal")?.run();
        } else changeMode("prefix");
        return;
      }
      if (event.key === "Escape") {
        changeMode("normal");
        return;
      }
      // Shift and other modifier events precede printable bindings such as % and ".
      if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      if (
        modeRef.current === "resize" &&
        /^[hjkl]$/i.test(event.key) &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        resizeRef.current(event.key.toLowerCase() as Direction);
        return;
      }
      const command = commandsRef.current.find(
        (c) =>
          c.key === event.key ||
          (c.id === "commands" && (event.key === "p" || event.key === "?")),
      );
      changeMode("normal");
      if (command && !event.ctrlKey && !event.altKey && !event.metaKey)
        command.run();
      else setNotice("Unknown workbench command. Ctrl-g ? shows bindings.");
    }
    const clear = () => changeMode("normal");
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("blur", clear);
    };
  }, [changeMode]);
  const resizeRef = useRef(resize);
  resizeRef.current = resize;

  function registerView(id: string, handle: ViewHandle | null) {
    if (handle) {
      handles.current.set(id, handle);
      if (id === layout?.activeId)
        setConnectionLabel(handle.terminal?.connectionAction.label ?? "");
    } else handles.current.delete(id);
  }

  return (
    <>
      <PaneCanvas
        preview={
          dialog?.kind === "views"
            ? {
                axis: dialog.axis,
                picker: (
                  <ViewPicker
                    cancel={closeDialog}
                    pending={createTerminal.isPending}
                    select={async (kind) => {
                      await newPane(dialog.axis, kind);
                      setDialog(null);
                    }}
                  />
                ),
              }
            : undefined
        }
        layout={layout}
        terminals={resources}
        dialogOpen={!!dialog}
        focus={focus}
        closePane={closePane}
        onAuthRequired={onAuthRequired}
        register={registerView}
      >
        {layout ? (
          <EmptyWorkspace
            hasSession={!!initialState.selectedSessionId}
            showDetached={() => openDialog({ kind: "terminals" })}
            showSessions={showSessions}
            newTerminal={() => newPane("x", "terminal")}
          />
        ) : (
          <LoadingWorkspace notice={notice} />
        )}
      </PaneCanvas>
      <StatusBar
        inert={dialog?.kind === "views"}
        session={session}
        branch={session ? branches.data?.[session.directory] : undefined}
        mode={mode}
        notice={notice}
        pending={pending > 0}
        zoomed={!!layout?.zoomedId}
        showSessions={showSessions}
        showCommands={() => openDialog({ kind: "commands" })}
      >
        <Resources
          observations={observations}
          session={session}
          onUnlink={(input) =>
            sessionAction(() => unlinkPull.mutateAsync(input))
          }
          notice={notice}
          sessionId={initialState.selectedSessionId}
          terminals={resources}
          open={dialog?.kind === "resources"}
          inspect={() => openDialog({ kind: "resources" })}
          close={closeDialog}
          focus={(id) => {
            closeDialog();
            const attached = terminalPane(layoutRef.current?.root ?? null, id);
            if (attached) focus(attached.id);
            else if (
              paneIds(layoutRef.current?.root ?? null).length >= MAX_PANES
            )
              setNotice("Close a pane to reopen this terminal.");
            else insert({ kind: "terminal", terminalId: id }, "x");
          }}
        />
      </StatusBar>
      {dialog?.kind === "sessions" && (
        <SessionDialog
          branches={branches.data ?? {}}
          observations={observations}
          initialView={dialog.initialView}
          sessions={initialState.sessions.map((session) =>
            session.id === initialState.selectedSessionId && layout
              ? { ...session, layout }
              : session,
          )}
          selectedId={initialState.selectedSessionId}
          close={closeDialog}
          onCreate={(directory) =>
            sessionAction((revision) =>
              createSession.mutateAsync({ directory, revision }),
            )
          }
          onSelect={(id, terminalId) =>
            sessionAction(
              (revision) =>
                selectSession.mutateAsync({ id, terminalId, revision }),
              true,
            )
          }
          onDelete={(id) =>
            sessionAction((revision) =>
              deleteSession.mutateAsync({ revision, id }),
            )
          }
          notice={notice}
        />
      )}
      {dialog?.kind === "commands" && (
        <CommandPicker
          commands={commands}
          close={closeDialog}
          notice={notice}
        />
      )}
      {dialog?.kind === "terminals" && (
        <DetachedTerminalPicker
          terminals={resources.filter(
            (t) => !terminalPane(layout?.root ?? null, t.id),
          )}
          close={closeDialog}
          reopen={(id) => {
            closeDialog();
            insert({ kind: "terminal", terminalId: id }, "x");
          }}
          terminate={terminate}
          notice={notice}
        />
      )}
    </>
  );
}
