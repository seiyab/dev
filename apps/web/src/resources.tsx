import { ResourceBadge, ActionControl, StatusIcon } from "./resource-badge.js";
import { serviceResource, type ResourceAction } from "./resource.js";
import { pullResources, type PullStatusQuery } from "./pulls.js";
import {
  pullUrl,
  type SessionAction,
  type WorkSession,
} from "@workbench/protocol";
import { ecq } from "@seiyab/ecq";
import { useQuery, useQueryClient } from "@tanstack/preact-query";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PortForward, TerminalResource } from "@workbench/protocol";
import { request, AuthenticationError, resourcesQuery } from "./api.js";
import styles from "./resources.module.css";

export function Resources({
  sessionId,
  session,
  act,
  notice,
  observations,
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
  observations: PullStatusQuery;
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
  const pulls = pullResources(session?.pulls ?? [], observations);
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
  const queryClient = useQueryClient();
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
  const resources = [...pulls, ...rows.map(serviceResource)];
  async function run(action: ResourceAction) {
    setFailed(false);
    switch (action.type) {
      case "open":
        return; // Native anchor
      case "focus":
        return focus(action.terminalId);
      case "unlink":
        return change("unlink", action.url);
      case "copy":
        try {
          await navigator.clipboard.writeText(action.text);
          setMessage("Copied to clipboard");
        } catch {
          setMessage("Copy manually: " + action.text);
        }
        return;
    }

    const path = "/api/sessions/" + sessionId + "/forwards";
    setMessage("");
    setBusy(true);
    const tab =
      action.type === "stop-forward"
        ? null
        : window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      if (action.type === "stop-forward")
        await request(path + "/" + action.forwardId, { method: "DELETE" });
      else {
        const forward = await request<PortForward>(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ listenerId: action.listenerId, mode: "http" }),
        });
        if (tab) tab.location.replace(forward.url);
        else setMessage("Forward ready. Use the Open link.");
      }
      await queryClient.invalidateQueries({
        queryKey: ecq.keyOf(resourcesQuery),
      });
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
      {resources.length > 0 && (
        <div class={styles.bar} aria-label="Session resources" role="region">
          <button onClick={inspect}>
            Resources <kbd>Ctrl-g i</kbd>
          </button>
          {resources.slice(0, 3).map((resource) => (
            <ResourceBadge
              key={resource.id}
              resource={resource}
              inspect={inspect}
            />
          ))}
          {resources.length > 3 && (
            <button onClick={inspect}>+{resources.length - 3}</button>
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
          {resources.map((resource) => (
            <section key={resource.id}>
              <strong class={styles.heading}>
                <StatusIcon status={resource.status} size={16} />
                {resource.label} {resource.title}
              </strong>
              <div>
                {resource.description}
                {resource.observedAt && (
                  <small>
                    {" "}
                    · Updated{" "}
                    {new Date(resource.observedAt).toLocaleTimeString()}
                  </small>
                )}
              </div>
              <div class={styles.actions}>
                {resource.actions.map((action) => (
                  <ActionControl
                    key={action.type}
                    action={action}
                    busy={busy}
                    run={run}
                    terminal={
                      action.type === "focus"
                        ? terminals.find((t) => t.id === action.terminalId)
                            ?.title
                        : undefined
                    }
                  />
                ))}
              </div>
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
          <div role="status">{message}</div>
        </dialog>
      )}
    </>
  );
}
