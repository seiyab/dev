import type { TerminalResource } from "@workbench/protocol";
import { FilterableDialog, PickerItem } from "./filterable-dialog.js";
import styles from "./detached-terminal-picker.module.css";

export function DetachedTerminalPicker({
  terminals,
  close,
  notice,
  reopen,
  terminate,
}: {
  terminals: TerminalResource[];
  close: () => void;
  notice: string;
  reopen: (id: string) => void;
  terminate: (id: string) => void;
}) {
  return (
    <FilterableDialog title="Detached terminals" close={close} notice={notice}>
      {(query) =>
        terminals.length === 0 ? (
          <p>No detached terminals. Closing a pane keeps its terminal here.</p>
        ) : (
          terminals
            .filter((t) => t.title.toLowerCase().includes(query))
            .map((terminal) => (
              <div class={styles.detachedItem} key={terminal.id}>
                <PickerItem onClick={() => reopen(terminal.id)}>
                  <span>Reopen {terminal.title}</span>
                  <span class={styles.muted}>{terminal.id.slice(0, 8)}</span>
                </PickerItem>
                <button
                  onClick={() => terminate(terminal.id)}
                  aria-label={`Terminate ${terminal.title}`}
                >
                  Terminate
                </button>
              </div>
            ))
        )
      }
    </FilterableDialog>
  );
}
