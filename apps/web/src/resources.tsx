import { usePulls } from "./pulls.js";
import {
  pullUrl,
  type SessionAction,
  type WorkSession,
} from "@workbench/protocol";
import { useQuery } from "@tanstack/preact-query";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  ServiceListener,
  PortForward,
  TerminalResource,
} from "@workbench/protocol";
import { request, AuthenticationError, resourcesQuery } from "./api.js";
import styles from "./resources.module.css";

function endpoint(row: ServiceListener) {
  const host =
    row.address === "::"
      ? "::1"
      : row.address === "0.0.0.0"
        ? "127.0.0.1"
        : row.address;
  return (host.includes(":") ? "[" + host + "]" : host) + ":" + row.port;
}
export function Resources({
  sessionId,
  session,
  act,
  notice,
  terminals,
  open,
  inspect,
  close,
  focus,
  onAuthRequired,
}: {
  session: WorkSession | undefined;
  act: (action: SessionAction) => Promise<boolean>;
  notice: string;
  sessionId: string | null;
  terminals: TerminalResource[];
  open: boolean;
  inspect: () => void;
  close: () => void;
  focus: (id: string) => void;
  onAuthRequired: () => void;
}) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const pulls = usePulls(!!session?.pulls.length)(session?.pulls ?? []);
  async function change(action: "link" | "unlink", input: string) {
    if (!session || busy) return;
    setMessage("");
    setFailed(false);
    if (!pullUrl(input)) {
      setMessage("Enter a URL like https://github.com/owner/repo/pull/123");
      return;
    }
    setBusy(true);
    const ok = await act({
      action,
      id: session.id,
      url: input,
      linkRevision: session.linkRevision,
    });
    if (ok) setUrl("");
    else setFailed(true);
    setBusy(false);
  }
  const query = useQuery({
    ...resourcesQuery(),
    refetchInterval: 3000,
    enabled: !!sessionId,
    gcTime: 0,
    retry: false,
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (query.error instanceof AuthenticationError) onAuthRequired();
  }, [query.error, onAuthRequired]);
  useEffect(() => {
    if (open) {
      setFailed(false);
      setMessage("");
      dialog.current?.showModal();
    }
  }, [open]);
  const rows = query.isError
    ? []
    : (query.data?.listeners.filter((row) => row.sessionId === sessionId) ??
      []);
  async function toggle(row: ServiceListener) {
    const path = "/api/sessions/" + sessionId + "/forwards";
    setMessage("");
    setBusy(true);
    const tab = row.forward ? null : window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      if (row.forward)
        await request(path + "/" + row.forward.id, { method: "DELETE" });
      else {
        const forward = await request<PortForward>(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ listenerId: row.id, mode: "http" }),
        });
        if (tab) tab.location.replace(forward.url);
        else setMessage("Forward ready. Use the Open link.");
      }
      await query.refetch();
    } catch (error) {
      tab?.close();
      if (error instanceof AuthenticationError) onAuthRequired();
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {(rows.length > 0 || pulls.length > 0) && (
        <div class={styles.bar} aria-label="Session resources" role="region">
          <button onClick={inspect}>
            Resources <kbd>Ctrl-g i</kbd>
          </button>
          {pulls[0] && (
            <a
              href={pulls[0].url}
              title={pulls[0].title}
              target="_blank"
              rel="noopener noreferrer"
            >
              {pulls[0].label} · {pulls[0].status}
            </a>
          )}
          {pulls.length > 1 && (
            <button onClick={inspect}>+{pulls.length - 1} PRs</button>
          )}
          {rows.slice(0, 3).map((row) =>
            row.forward ? (
              <a
                key={row.id}
                href={row.forward.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                :{row.port} ↗
              </a>
            ) : (
              <button key={row.id} onClick={inspect}>
                :{row.port} {row.processName}
              </button>
            ),
          )}
          {rows.length > 3 && (
            <button onClick={inspect}>+{rows.length - 3}</button>
          )}
        </div>
      )}
      {open && (
        <dialog
          ref={dialog}
          class={styles.inspector}
          aria-label="Resource Inspector"
          onCancel={close}
        >
          <header>
            <strong>Resource Inspector</strong>
            <button onClick={close}>Close</button>
          </header>
          {session && (
            <form
              class={styles.actions}
              onSubmit={(e) => {
                e.preventDefault();
                void change("link", url);
              }}
            >
              <input
                aria-label="GitHub pull request URL"
                placeholder="https://github.com/owner/repo/pull/123"
                value={url}
                onInput={(e) => setUrl(e.currentTarget.value)}
                required
                disabled={busy}
              />
              <button disabled={busy}>Link pull request</button>
            </form>
          )}
          {failed && (
            <p role="alert">{notice || "Could not update links. Try again."}</p>
          )}
          {pulls.map((p) => (
            <section key={p.url}>
              <div class={styles.actions}>
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.label} {p.title}
                </a>
                <button
                  disabled={busy}
                  onClick={() => void change("unlink", p.url)}
                >
                  Unlink
                </button>
              </div>
              {p.status}{" "}
              {p.observedAt && (
                <small>
                  {" "}
                  · Updated {new Date(p.observedAt).toLocaleTimeString()}
                </small>
              )}
            </section>
          ))}
          {!rows.length && (
            <p>
              {query.isError
                ? "Listener discovery unavailable"
                : query.isPending
                  ? "Checking ports…"
                  : "No TCP listeners in this session."}
            </p>
          )}
          {rows.map((row) => (
            <section key={row.id}>
              <strong>{row.processName}</strong> <code>{endpoint(row)}</code>
              <div class={styles.actions}>
                <button onClick={() => focus(row.terminalId)}>
                  Focus terminal ·{" "}
                  {terminals.find((t) => t.id === row.terminalId)?.title ??
                    row.terminalId}
                </button>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(endpoint(row));
                      setMessage("Container address copied");
                    } catch {
                      setMessage("Copy the address shown above.");
                    }
                  }}
                >
                  Copy container address
                </button>
                {row.forward && (
                  <a
                    href={row.forward.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open ↗
                  </a>
                )}
                {row.canForward && (
                  <button disabled={busy} onClick={() => void toggle(row)}>
                    {row.forward ? "Stop forwarding" : "Open as HTTP"}
                  </button>
                )}
              </div>
            </section>
          ))}
          <div role="status">{message}</div>
        </dialog>
      )}
    </>
  );
}
