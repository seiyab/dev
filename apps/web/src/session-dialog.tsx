import { ResourceBadge, StatusIcon } from "./resource-badge.js";
import { latestLinks, pullResources, usePullObservations } from "./pulls.js";
import { useEffect, useRef, useState } from "preact/hooks";
import { useQuery } from "@tanstack/preact-query";
import {
  MAX_PANES,
  paneIds,
  type WorkSession,
  type SessionAction,
} from "@workbench/protocol";
import { agentsQuery, AuthenticationError } from "./api.js";
import styles from "./session-dialog.module.css";

export type SessionDialogMode =
  "sessions" | "create-session" | "rename-session";

export function SessionDialog({
  mode,
  sessions,
  onAuthRequired,
  selectedId,
  close,
  act,
  notice,
}: {
  mode: SessionDialogMode;
  sessions: WorkSession[];
  onAuthRequired: () => void;
  selectedId: string | null;
  close: () => void;
  act: (action: SessionAction) => Promise<boolean>;
  notice: string;
}) {
  const observations = usePullObservations(sessions.length > 0);
  const dialog = useRef<HTMLDialogElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const selected = sessions.find((s) => s.id === selectedId);
  const [view, setView] = useState<SessionDialogMode | "delete">(mode);
  const [target, setTarget] = useState<WorkSession | undefined>(selected);
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState(
    mode === "rename-session" ? (selected?.name ?? "") : "",
  );
  const [directory, setDirectory] = useState(selected?.directory ?? ".");
  const [busy, setBusy] = useState(false);
  const agentQuery = useQuery({
    ...agentsQuery(),
    enabled: view === "sessions",
    refetchInterval: view === "sessions" ? 2000 : false,
    gcTime: 0,
  });
  const agents = agentQuery.isError ? [] : (agentQuery.data ?? []);
  useEffect(() => {
    if (agentQuery.error instanceof AuthenticationError) onAuthRequired();
  }, [agentQuery.error, onAuthRequired]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (view === "sessions") {
      focusSession();
      return;
    }
    dialog.current
      ?.querySelector<HTMLInputElement | HTMLButtonElement>(
        "input, button[data-initial-focus]",
      )
      ?.focus();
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
    setName("");
    setView("create-session");
  }
  function handleKeyDown(event: KeyboardEvent) {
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
              : view === "delete"
                ? "Delete session"
                : "Rename session"}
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
          <button
            disabled={busy}
            onClick={() => setShowArchived((value) => !value)}
          >
            {showArchived ? "Hide archived sessions" : "Show archived sessions"}
          </button>
          <div ref={list} class={styles.list}>
            {sessions
              .filter((s) => showArchived || !s.archived)
              .map((s) => ({
                s,
                pulls: pullResources(
                  latestLinks(s, observations).pulls,
                  observations,
                  s.archived,
                ),
              }))
              .filter(({ s, pulls }) =>
                `${s.name} ${s.directory} ${pulls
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
                  <div class={styles.row} key={s.id}>
                    <button
                      disabled={busy}
                      class={styles.select}
                      aria-current={s.id === selectedId ? "true" : undefined}
                      aria-description={status}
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
                        <span>
                          {s.archived ? "Reopen" : "Switch to"} {s.name}
                          {s.id === selectedId ? " (current)" : ""}
                        </span>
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
                      <small>
                        {s.directory}
                        {s.archived ? " · Archived" : ""}
                      </small>
                    </button>
                    <button
                      disabled={busy}
                      aria-label={`Rename ${s.name}`}
                      onClick={() => {
                        setTarget(s);
                        setName(s.name);
                        setView("rename-session");
                      }}
                    >
                      Rename
                    </button>
                    {!s.archived && (
                      <button
                        disabled={busy}
                        aria-label={`Archive ${s.name}`}
                        onClick={() =>
                          void submit({ action: "archive", id: s.id })
                        }
                      >
                        Archive
                      </button>
                    )}
                    <button
                      disabled={busy}
                      aria-label={`Delete ${s.name}`}
                      onClick={() => {
                        setTarget(s);
                        setView("delete");
                      }}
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
            Delete “{target?.name}” and terminate all of its terminals? Its
            saved layout will be removed. Files in its directory will remain.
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (view === "create-session")
              void submit({ action: "create", name, directory });
            else if (target)
              void submit({ action: "rename", id: target.id, name });
          }}
        >
          <label>
            Session name
            <input
              required
              maxLength={80}
              value={name}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </label>
          {view === "create-session" && (
            <label>
              Working directory
              <input
                required
                value={directory}
                onInput={(e) => setDirectory(e.currentTarget.value)}
              />
              <small>
                Existing directory inside the workspace. Relative paths start at
                the workspace root.
              </small>
            </label>
          )}
          <div class={styles.actions}>
            <button
              type="button"
              disabled={busy}
              onClick={() => setView("sessions")}
            >
              Back
            </button>
            <button disabled={busy} type="submit">
              {view === "create-session" ? "Create session" : "Save name"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
