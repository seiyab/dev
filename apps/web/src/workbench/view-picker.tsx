import { useLayoutEffect, useRef } from "preact/hooks";
import { isEscape } from "#src/dialog.js";
import type { ViewSpec } from "@workbench/protocol";
import styles from "./pane-canvas.module.css";

export interface PickerView {
  kind: "picker";
  pending: boolean;
  select: (kind: ViewSpec["kind"]) => void;
  cancel: () => void;
}
export function ViewPicker({
  pending,
  select,
  cancel,
  views,
}: PickerView & {
  views: Record<ViewSpec["kind"], { key: string; title: string }>;
}) {
  const picker = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    picker.current?.querySelector("button")?.focus();
  }, []);
  const kinds = Object.keys(views) as ViewSpec["kind"][];
  return (
    <div
      ref={picker}
      class={styles.picker}
      role="dialog"
      aria-label="Open view"
      onKeyDown={(event) => {
        if (pending || event.isComposing) return;
        if (isEscape(event)) {
          event.preventDefault();
          cancel();
          return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const kind = kinds.find(
          (k) => views[k].key === event.key.toLowerCase(),
        );
        if (kind) {
          event.preventDefault();
          select(kind);
        }
      }}
    >
      <div>
        <strong>{pending ? "Opening…" : "Open view"}</strong>
        {kinds.map((kind) => (
          <button disabled={pending} key={kind} onClick={() => select(kind)}>
            <span>{views[kind].title}</span>
            <kbd>{views[kind].key}</kbd>
          </button>
        ))}
        <button disabled={pending} onClick={cancel}>
          Cancel <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}
