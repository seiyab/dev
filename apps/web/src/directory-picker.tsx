import { Folder, FolderCode, GitBranch } from "lucide-preact";
import { useQuery } from "@tanstack/preact-query";
import { useEffect, useRef, useState } from "preact/hooks";
import { directoryQuery } from "./api.js";
import styles from "./session-dialog.module.css";

export function basename(path: string) {
  return path.split("/").filter(Boolean).pop() ?? "/";
}

export function SessionLabel({
  directory,
  name,
  branch,
}: {
  directory: string;
  name?: string;
  branch?: string;
}) {
  const Icon = branch ? FolderCode : Folder;
  return (
    <span class={styles.label} title={directory}>
      {name && <strong>{name}</strong>}
      <span>
        <Icon size={15} aria-hidden="true" />
        {basename(directory)}
      </span>
      {branch && (
        <span class={styles.branch}>
          <GitBranch size={14} aria-hidden="true" />
          {branch}
        </span>
      )}
    </span>
  );
}

export function DirectoryPicker({
  busy,
  choose,
  close,
}: {
  busy: boolean;
  choose: (path: string) => void;
  close: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(path), 120);
    return () => clearTimeout(timer);
  }, [path]);
  const results = useQuery({
    ...directoryQuery(query),
    gcTime: 0,
    refetchInterval: 5000,
    enabled: path === query,
  });
  const rows = path === query ? (results.data ?? []) : [];
  const current = rows[index];
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [index, query, rows.length]);
  function change(value: string) {
    setPath(value);
    setIndex(0);
  }
  function keys(event: KeyboardEvent) {
    if (event.isComposing || busy || event.altKey || event.metaKey) return;
    const editing = event.target === input.current;
    const key = event.key;
    if (key === "Escape" || (key === "[" && event.ctrlKey)) {
      event.preventDefault();
      if (editing) list.current?.focus();
      else close();
      return;
    }
    if (event.ctrlKey) return;
    if (!editing && key === "/") input.current?.focus();
    else if (key === "ArrowDown" || (!editing && key === "j"))
      setIndex(Math.max(0, Math.min(rows.length - 1, index + 1)));
    else if (key === "ArrowUp" || (!editing && key === "k"))
      setIndex(Math.max(0, index - 1));
    else if (key === "Tab" && !event.shiftKey && current) {
      change(current.path + "/");
      input.current?.focus();
    } else if (key === "Enter") {
      if (current) choose(current.directory);
      else if (path) choose(path);
    } else return;
    event.preventDefault();
  }
  return (
    <div onKeyDown={keys}>
      <input
        ref={input}
        readOnly={busy}
        aria-label="Working directory"
        placeholder="Search or enter a workspace path…"
        value={path}
        onInput={(e) => change(e.currentTarget.value)}
        aria-controls="directories"
        aria-activedescendant={current ? "dir-" + index : undefined}
        role="combobox"
        aria-expanded="true"
      />
      <div
        id="directories"
        data-initial-focus
        ref={list}
        role="listbox"
        aria-label="Directories"
        aria-activedescendant={current ? "dir-" + index : undefined}
        tabIndex={0}
        class={styles.list}
      >
        {rows.map((row, i) => (
          <div key={row.directory} role="presentation">
            {(!i || row.recent !== rows[i - 1].recent) && (
              <div class={styles.group}>
                {row.recent ? "Recent" : path ? "Directories" : "Workspace"}
              </div>
            )}
            <div
              id={"dir-" + i}
              role="option"
              aria-selected={i === index}
              class={styles.choice}
              title={row.directory}
              onClick={() => !busy && choose(row.directory)}
            >
              <SessionLabel {...row} />
              {row.path.includes("/") && <small>{row.path}</small>}
              {row.open && <small>Open</small>}
            </div>
          </div>
        ))}
        {!rows.length && (
          <p>
            {results.isError
              ? "Unable to list directories"
              : path !== query || results.isPending
                ? "Loading directories…"
                : "No matching directories"}
          </p>
        )}
      </div>
      <small>
        j/k Move · / Search · Tab Complete · Enter{" "}
        {current?.open ? "Switch" : "Create"} · Esc Back
      </small>
    </div>
  );
}
