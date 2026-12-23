import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import styles from "./workbench.module.css";

export function FilterableDialog({
  title,
  close,
  notice,
  children,
}: {
  title: string;
  close: () => void;
  notice: string;
  children: (query: string) => ComponentChildren;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }, []);
  return (
    <dialog
      class={styles.dialog}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-labelledby="picker-title"
    >
      <div class={styles.dialogHeading}>
        <h2 id="picker-title">{title}</h2>
        <button onClick={close} aria-label="Close dialog">
          ×
        </button>
      </div>
      <input
        aria-label="Filter"
        placeholder="Filter…"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <div class={styles.pickerItems}>
        {notice && <p role="alert">{notice}</p>}
        {children(query.toLowerCase())}
      </div>
    </dialog>
  );
}
