import { Dialog } from "./dialog.js";
import { ResourceBadge, ActionControl, StatusIcon } from "./resource-badge.js";
import { serviceResource, type ResourceAction } from "./resource.js";
import { pullResources, type PullStatusQuery } from "./pulls.js";
import { ecq } from "@seiyab/ecq";
import { useMutation, useQuery, useQueryClient } from "@tanstack/preact-query";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
  PortForward,
  TerminalResource,
  UnlinkSessionPullRequest,
  WorkSession,
} from "@workbench/protocol";
import { request, queries } from "./api.js";
import styles from "./resources.module.css";

export function Resources({
  sessionId,
  session,
  onUnlink,
  notice,
  observations,
  terminals,
  open,
  inspect,
  close,
  focus,
}: {
  session: WorkSession | undefined;
  onUnlink: (
    input: UnlinkSessionPullRequest & { id: string; url: string },
  ) => Promise<boolean>;
  notice: string;
  observations: PullStatusQuery;
  sessionId: string | null;
  terminals: TerminalResource[];
  open: boolean;
  inspect: () => void;
  close: () => void;
  focus: (id: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const pulls = pullResources(session?.pulls ?? [], observations);
  async function unlink(url: string) {
    if (!session || busy) return;
    setMessage("");
    setBusy(true);
    const ok = await onUnlink({
      id: session.id,
      url,
      linkRevision: session.linkRevision,
    });
    setFailed(!ok);
    setBusy(false);
  }
  const queryClient = useQueryClient();
  const query = useQuery({
    ...queries.resources.get(),
    refetchInterval: 3000,
    enabled: !!sessionId,
    gcTime: 0,
    retry: false,
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setFailed(false);
      setMessage("");
    }
  }, [open]);
  const rows = query.isError
    ? []
    : (query.data?.listeners.filter((row) => row.sessionId === sessionId) ??
      []);
  const resources = [...pulls, ...rows.map(serviceResource)];
  const [selectedId, setSelectedId] = useState<string>();
  const selected =
    resources.find((resource) => resource.id === selectedId) ?? resources[0];
  const selectedRow = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    setSelectedId(open ? selected?.id : undefined);
    const row = selectedRow.current;
    if (row && !row.contains(document.activeElement)) row.focus();
  }, [open, selected?.id]);

  function handleKey(event: KeyboardEvent) {
    if (
      !selected ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const { key } = event;
    const row = selectedRow.current;
    if (!row) return;
    if (
      key === "j" ||
      key === "ArrowDown" ||
      key === "k" ||
      key === "ArrowUp"
    ) {
      event.preventDefault();
      const step = key === "j" || key === "ArrowDown" ? 1 : -1;
      const next = resources[resources.indexOf(selected) + step];
      if (next) setSelectedId(next.id);
      return;
    }
    if (!/^[a-z]$/.test(key)) return;
    const control = row.querySelector<HTMLElement>(
      `[aria-keyshortcuts="${key}"]`,
    );
    if (control) {
      event.preventDefault();
      if (!event.repeat) control.click();
    }
  }

  const path = "/api/sessions/" + sessionId + "/forwards";
  const stopForward = useMutation({
    mutationFn: (id: string) => request(path + "/" + id, { method: "DELETE" }),
  });
  const startForward = useMutation({
    mutationFn: (listenerId: string) =>
      request<PortForward>(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listenerId, mode: "http" }),
      }),
  });
  async function run(action: ResourceAction) {
    setFailed(false);
    switch (action.type) {
      case "open":
        return; // Native anchor
      case "focus":
        return focus(action.terminalId);
      case "unlink":
        return unlink(action.url);
      case "copy":
        try {
          await navigator.clipboard.writeText(action.text);
          setMessage("Copied to clipboard");
        } catch {
          setMessage("Copy manually: " + action.text);
        }
        return;
    }

    setMessage("");
    setBusy(true);
    const tab =
      action.type === "stop-forward"
        ? null
        : window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      if (action.type === "stop-forward")
        await stopForward.mutateAsync(action.forwardId);
      else {
        const forward = await startForward.mutateAsync(action.listenerId);
        if (tab) tab.location.replace(forward.url);
        else setMessage("Forward ready. Use the Open link.");
      }
      await queryClient.invalidateQueries({
        queryKey: ecq.keyOf(queries.resources.get),
      });
    } catch (error) {
      tab?.close();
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
        <Dialog
          class={styles.inspector}
          aria-label="Resource Inspector"
          onKeyDown={handleKey}
          close={close}
        >
          <header>
            <strong>Resource Inspector</strong>
            <span>
              <kbd>j</kbd>/<kbd>k</kbd> Navigate
            </span>
            <button onClick={close}>
              Close <kbd aria-hidden="true">Esc</kbd>
            </button>
          </header>
          {failed && (
            <p role="alert">{notice || "Could not update links. Try again."}</p>
          )}
          {resources.map((resource) => (
            <section
              key={resource.id}
              ref={resource === selected ? selectedRow : undefined}
              data-initial-focus={resource === selected ? "" : undefined}
              aria-current={resource === selected ? "true" : undefined}
              aria-label={resource.label}
              tabIndex={-1}
              onFocusIn={() => setSelectedId(resource.id)}
              onClick={() => setSelectedId(resource.id)}
            >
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
        </Dialog>
      )}
    </>
  );
}
