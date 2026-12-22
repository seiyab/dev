import styles from "./workbench.module.css";

export function EmptyWorkspace({
  hasSession,
  showDetached,
  showSessions,
  newTerminal,
}: {
  hasSession: boolean;
  showDetached: () => void;
  showSessions: () => void;
  newTerminal: () => void;
}) {
  return (
    <div class={styles.empty}>
      <h2>{hasSession ? "No open panes" : "Choose a work session"}</h2>
      <p>
        {hasSession
          ? "Reopen a detached terminal or start a new one."
          : "Use Ctrl-g s to create or reopen a session."}
      </p>
      {hasSession ? (
        <>
          <button onClick={showDetached}>Detached terminals</button>{" "}
          <button onClick={newTerminal}>New terminal</button>
        </>
      ) : (
        <button onClick={showSessions}>Choose session</button>
      )}
    </div>
  );
}
