import {
  CircleAlert,
  Clock3,
  CircleCheck,
  CircleDot,
  CircleDashed,
  CircleCheckBig,
  CircleHelp,
  Copy,
  ExternalLink,
  SquareTerminal,
  Unlink,
  ArrowUpRight,
  CircleStop,
} from "lucide-preact";
import type { Resource, ResourceAction, ResourceStatus } from "./resource.js";
import styles from "./resources.module.css";

const icons = {
  attention: CircleAlert,
  pending: Clock3,
  success: CircleCheck,
  active: CircleDot,
  inactive: CircleDashed,
  completed: CircleCheckBig,
  unknown: CircleHelp,
};
export function StatusIcon({
  status,
  size = 14,
}: {
  status: ResourceStatus;
  size?: number;
}) {
  const Icon = icons[status];
  return <Icon size={size} class={styles[status]} aria-hidden="true" />;
}

export function ResourceBadge({
  resource,
  inspect,
}: {
  resource: Resource;
  inspect?: () => void;
}) {
  const { label, title, description, status, actions } = resource;
  const details = [label, title, description].join(" · ");
  const content = (
    <>
      <StatusIcon status={status} />
      {label}
    </>
  );
  const props = { class: styles.badge, title: details, "aria-label": details };
  // Picker badges belong to the session switch button.
  if (!inspect) return <span {...props}>{content}</span>;
  const primary = actions[0];
  return primary?.type === "open" ? (
    <a {...props} href={primary.url} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  ) : (
    <button {...props} onClick={inspect}>
      {content}
    </button>
  );
}

const controls = {
  copy: [Copy, "Copy", "y"],
  open: [ExternalLink, "Open", "o"],
  focus: [SquareTerminal, "Focus terminal", "t"],
  unlink: [Unlink, "Unlink", "d"],
  forward: [ArrowUpRight, "Open as HTTP", "o"],
  "stop-forward": [CircleStop, "Stop forwarding", "d"],
} as const;
export function ActionControl({
  action,
  run,
  busy,
  terminal,
}: {
  action: ResourceAction;
  run: (action: ResourceAction) => void;
  busy: boolean;
  terminal?: string;
}) {
  const [Icon, label, shortcut] = controls[action.type];
  const content = (
    <>
      <Icon size={16} aria-hidden="true" />
      {label}
      {terminal && " · " + terminal}
      <kbd aria-hidden="true">{shortcut}</kbd>
    </>
  );
  return action.type === "open" ? (
    <a
      aria-keyshortcuts={shortcut}
      href={action.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {content}
    </a>
  ) : (
    <button
      aria-keyshortcuts={shortcut}
      disabled={busy}
      onClick={() => run(action)}
    >
      {content}
    </button>
  );
}
