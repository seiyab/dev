import { DirectoryPicker, SessionLabel, basename } from "./directory-picker.js";
import { ResourceBadge, StatusIcon } from "./resource-badge.js";
import { pullResources, type PullStatusQuery } from "./pulls.js";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useQuery } from "@tanstack/preact-query";
import {
  MAX_PANES,
  paneIds,
  type WorkSession,
  type SessionAction,
} from "@workbench/protocol";
import { agentsQuery } from "./api.js";
import styles from "./session-dialog.module.css";

export type SessionDialogInitialView = "sessions" | "create-session";

export function SessionDialog({
  initialView,
  branches,
  sessions,
  selectedId,
  close,
  act,
  notice,
  observations,
}: {
  initialView: SessionDialogInitialView;
  branches: Record<string, string>;
  sessions: WorkSession[];
  selectedId: string | null;
  close: () => void;
  act: (action: SessionAction) => Promise<boolean>;
  notice: string;
  observations: PullStatusQuery;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const selected = sessions.find((s) => s.id === selectedId);
  const [view, setView] = useState<SessionDialogInitialView | "delete">(
    initialView,
  );
  const [target, setTarget] = useState<WorkSession | undefined>(selected);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const agentQuery = useQuery({
    ...agentsQuery(),
    enabled: view === "sessions",
    refetchInterval: view === "sessions" ? 2000 : false,
    gcTime: 0,
  });
  const agents = agentQuery.isError ? [] : (agentQuery.data ?? []);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  useLayoutEffect(() => {
    if (view === "sessions") {
      focusSession();
      return;
    }
    dialog.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, [view]);
  function focusSession() {
    const current = list.current?.querySelector<HTMLButtonElement>(
      '[aria-current="true"]',
    );
    const first = list.current?.querySelector<HTMLButtonElement>(
      `.${styles.select}`,
    );
    (current ?? first ?? create.current)?.focus();
  }
  function showCreateForm() {
    setView("create-session");
  }
  function showDeleteForm(session: WorkSession) {
    setTarget(session);
    setView("delete");
  }
  function handleKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    const controlBracket =
      event.key === "[" &&
      event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey;
    if (controlBracket && !event.isComposing) {
      event.preventDefault();
      if (busy) return;
      if (event.target === filter.current) focusSession();
      else close();
      return;
    }

    if (
      view !== "sessions" ||
      busy ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;

    if (event.target === filter.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        focusSession();
      } else if (event.key === "Enter") {
        event.preventDefault();
        list.current
          ?.querySelector<HTMLButtonElement>(`.${styles.select}`)
          ?.click();
      }
      return;
    }

    switch (event.key) {
      case "/":
        event.preventDefault();
        filter.current?.focus();
        break;
      case "n":
        event.preventDefault();
        showCreateForm();
        break;
      case "d": {
        if (!(event.target instanceof HTMLElement)) return;
        const row = event.target.closest<HTMLElement>("[data-session-id]");
        const session = sessions.find((s) => s.id === row?.dataset.sessionId);
        if (!session) return;
        event.preventDefault();
        showDeleteForm(session);
        break;
      }
      case "j":
      case "k": {
        event.preventDefault();
        const buttons = Array.from(
          list.current?.querySelectorAll<HTMLButtonElement>(
            `.${styles.select}`,
          ) ?? [],
        );
        const index = buttons.findIndex((button) => button === event.target);
        const next =
          event.key === "j"
            ? Math.min(index + 1, buttons.length - 1)
            : index < 0
              ? buttons.length - 1
              : Math.max(index - 1, 0);
        buttons[next]?.focus();
        break;
      }
    }
  }
  async function submit(action: SessionAction) {
    if (busy) return;
    setBusy(true);
    try {
      if (await act(action)) close();
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      class={styles.dialog}
      aria-labelledby="session-title"
      onKeyDown={handleKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div class={styles.heading}>
        <h2 id="session-title">
          {view === "sessions"
            ? "Work sessions"
            : view === "create-session"
              ? "Create session"
              : "Delete session"}
        </h2>
        <button disabled={busy} onClick={close} aria-label="Close dialog">
          ×
        </button>
      </div>
      {notice && <p role="alert">{notice}</p>}
      {view === "sessions" ? (
        <>
          <input
            ref={filter}
            aria-keyshortcuts="/"
            aria-label="Filter sessions"
            placeholder="Filter sessions…"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <div ref={list} class={styles.list}>
            {sessions
              .map((s) => ({
                s,
                pulls: pullResources(s.pulls, observations),
              }))
              .filter(({ s, pulls }) =>
                `${s.name ?? ""} ${s.directory} ${branches[s.directory] ?? ""} ${pulls
                  .map((p) => p.label + " " + (p.title ?? ""))
                  .join(" ")}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map(({ s, pulls }) => {
                const waiting = agents
                  .filter(
                    (agent) =>
                      agent.sessionId === s.id && agent.state === "needs-input",
                  )
                  .sort((a, b) => a.since - b.since)[0];
                const panes = paneIds(s.layout.root);
                const layoutFull =
                  waiting &&
                  panes.length >= MAX_PANES &&
                  !panes.includes(waiting.terminalId);
                const working = agents.some(
                  (agent) =>
                    agent.sessionId === s.id && agent.state === "working",
                );
                const status = waiting
                  ? layoutFull
                    ? "Codex needs input (pane limit reached)"
                    : "Codex needs input"
                  : working
                    ? "Codex working"
                    : undefined;
                return (
                  <div class={styles.row} key={s.id} data-session-id={s.id}>
                    <button
                      disabled={busy}
                      class={styles.select}
                      aria-current={s.id === selectedId ? "true" : undefined}
                      aria-description={status}
                      aria-label={[
                        "Switch to",
                        s.name,
                        basename(s.directory),
                        branches[s.directory],
                        s.id === selectedId ? "(current)" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() =>
                        void submit({
                          action: "select",
                          id: s.id,
                          terminalId: layoutFull
                            ? undefined
                            : waiting?.terminalId,
                        })
                      }
                    >
                      <span class={styles.sessionTitle}>
                        <SessionLabel {...s} branch={branches[s.directory]} />
                        {status && (
                          <span
                            aria-hidden="true"
                            title={status}
                            class={waiting ? styles.agentIcon : styles.working}
                          >
                            {waiting && <StatusIcon status="attention" />}
                          </span>
                        )}
                      </span>
                      {pulls.length > 0 && (
                        <span class={styles.badges}>
                          {pulls.map((p) => (
                            <ResourceBadge key={p.id} resource={p} />
                          ))}
                        </span>
                      )}
                    </button>
                    <button
                      disabled={busy}
                      aria-label={`Delete ${s.name ?? basename(s.directory)}`}
                      aria-keyshortcuts="d"
                      onClick={() => showDeleteForm(s)}
                    >
                      Delete
                    </button>
                  </div>
                );
              })}
          </div>
          <button
            ref={create}
            aria-keyshortcuts="n"
            disabled={busy}
            onClick={showCreateForm}
          >
            Create session
          </button>
        </>
      ) : view === "delete" ? (
        <>
          <p>
            Delete “{target?.name ?? target?.directory}” and terminate all of
            its terminals? Its saved layout will be removed. Files in its
            directory will remain.
          </p>
          <div class={styles.actions}>
            <button
              data-initial-focus
              disabled={busy}
              onClick={() => setView("sessions")}
            >
              Cancel
            </button>
            <button
              disabled={busy}
              onClick={() =>
                target && void submit({ action: "delete", id: target.id })
              }
            >
              Delete session and terminate terminals
            </button>
          </div>
        </>
      ) : (
        <DirectoryPicker
          busy={busy}
          close={close}
          choose={(directory) => void submit({ action: "create", directory })}
        />
      )}
    </dialog>
  );
}
