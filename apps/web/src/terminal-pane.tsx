import styles from "./terminal-pane.module.css";
import "@xterm/xterm/css/xterm.css";
import { useLayoutEffect } from "preact/hooks";
import {
  useTerminalConnection,
  type TerminalHandle as ConnectionHandle,
} from "./use-terminal-connection.js";

export interface TerminalHandle extends ConnectionHandle {
  connectionAction: { label: string; run: () => void };
}
interface TerminalPaneProps {
  id: string;
  title: string;
  active: boolean;
  onFocus: () => void;
  onClose: () => void;
  onAuthRequired: () => void;
  register: (handle: TerminalHandle | null) => void;
}

export function TerminalPane(props: TerminalPaneProps) {
  return <TerminalPaneInstance key={props.id} {...props} />;
}

function TerminalPaneInstance({
  id,
  title,
  active,
  onFocus,
  onClose,
  onAuthRequired,
  register,
}: TerminalPaneProps) {
  const {
    host,
    status,
    connected,
    ended,
    handle,
    disconnect,
    reconnect,
    recreate,
  } = useTerminalConnection({ id, active, onAuthRequired, onExit: onClose });
  const connectionAction = ended
    ? { label: "Recreate", run: recreate }
    : connected
      ? { label: "Disconnect", run: disconnect }
      : { label: "Reconnect", run: reconnect };
  useLayoutEffect(() => {
    register({ ...handle, connectionAction });
    return () => register(null);
  });

  return (
    <div class={styles.content} onPointerDown={onFocus} onFocusIn={onFocus}>
      <div class={styles.host} ref={host} role="region" aria-label={title} />
      <div class={status === "Connected" ? styles.silent : styles.message}>
        <span role="status">{status}</span>
        {!connected && status !== "Connecting" && (
          <button onClick={connectionAction.run}>
            {connectionAction.label}
          </button>
        )}
      </div>
    </div>
  );
}
