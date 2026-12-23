import { Dialog } from "#src/dialog.js";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import styles from "./filterable-dialog.module.css";

export function PickerItem({
  children,
  onClick,
}: {
  children: ComponentChildren;
  onClick: () => void;
}) {
  return (
    <button class={styles.item} onClick={onClick}>
      {children}
    </button>
  );
}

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
  const [query, setQuery] = useState("");
  return (
    <Dialog class={styles.dialog} close={close} aria-labelledby="picker-title">
      <div class={styles.dialogHeading}>
        <h2 id="picker-title">{title}</h2>
        <button onClick={close} aria-label="Close dialog">
          ×
        </button>
      </div>
      <input
        data-initial-focus
        aria-label="Filter"
        placeholder="Filter…"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <div class={styles.pickerItems}>
        {notice && <p role="alert">{notice}</p>}
        {children(query.toLowerCase())}
      </div>
    </Dialog>
  );
}
