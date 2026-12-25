import { SessionLabel } from "#src/directory-picker.js";
import type { ComponentChildren } from "preact";
import type { WorkSession } from "@workbench/protocol";
import styles from "./status-bar.module.css";

export type WorkbenchMode = "normal" | "prefix" | "resize";

export function StatusBar({
  inert,
  session,
  branch,
  mode,
  notice,
  pending,
  zoomed,
  showSessions,
  showCommands,
  children,
}: {
  inert: boolean;
  session?: WorkSession;
  branch?: string;
  mode: WorkbenchMode;
  notice: string;
  pending: boolean;
  zoomed: boolean;
  showSessions: () => void;
  showCommands: () => void;
  children: ComponentChildren;
}) {
  return (
    <footer
      inert={inert}
      class={styles.status}
      data-layout-status
      aria-busy={pending}
    >
      {mode === "normal" && !notice && (
        <button
          class={styles.session}
          onClick={showSessions}
          title={session?.directory}
        >
          <strong>LOCAL</strong>{" "}
          {session ? (
            <SessionLabel {...session} branch={branch} />
          ) : (
            "Choose session"
          )}
        </button>
      )}
      <span role="status" class={styles.feedback}>
        {mode === "prefix"
          ? 'Ctrl-g → % split ↔ · " split ↕ · h/j/k/l focus · H/J/K/L resize · [ history · z zoom · x close · d detached · s sessions · n new · i resources · Esc cancel'
          : mode === "resize"
            ? "Resize mode · h/j/k/l move boundary · Escape finishes"
            : notice || (zoomed ? "Zoomed · Ctrl-g z to restore" : "")}
      </span>
      {children}
      <button onClick={showCommands}>Ctrl-g ? Help</button>
    </footer>
  );
}
