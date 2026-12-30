export const MAX_PANES = 16;
export const MAX_TERMINALS = 64;
export type Direction = "h" | "j" | "k" | "l";
export type ViewSpec = { kind: "terminal"; terminalId: string };
export interface Pane<V = ViewSpec> {
  type: "pane";
  id: string;
  view: V;
}
export type PaneNode<V = ViewSpec> =
  | Pane<V>
  | {
      type: "split";
      id: string;
      axis: "x" | "y";
      ratio: number;
      first: PaneNode<V>;
      second: PaneNode<V>;
    };
export interface Layout<V = ViewSpec> {
  root: PaneNode<V> | null;
  activeId: string | null;
  zoomedId: string | null;
}
export interface TerminalResource {
  id: string;
  title: string;
  started: boolean;
  sessionId: string;
}
export interface WorkSession {
  pulls: string[];
  suppressedPulls?: string[];
  linkRevision: number;
  id: string;
  name?: string;
  directory: string;
  layout: Layout;
}
// Link-only changes leave the layout revision untouched. Session IDs cannot
// contain separators, and a new session has no links until its first edit.
export function linkVersion(
  sessions: Pick<WorkSession, "id" | "linkRevision">[],
) {
  return sessions
    .filter((s) => s.linkRevision > 0)
    .map((s) => s.id + ":" + s.linkRevision)
    .join(",");
}

export interface AgentStatus {
  terminalId: string;
  sessionId: string;
  state: "working" | "needs-input";
  since: number;
}
export type DeleteSessionRequest = { revision: number };
export type LinkSessionPullRequest = { url: string; linkRevision: number };
export type UnlinkSessionPullRequest = { linkRevision: number };
export interface DirectoryChoice {
  directory: string;
  path: string;
  open: boolean;
  recent: boolean;
  branch?: string;
}
export interface WorkspaceState {
  recentDirectories?: string[];
  version: 4;
  sessions: WorkSession[];
  selectedSessionId: string | null;
  revision: number;
  terminals: TerminalResource[];
  /** Selected session layout, retained as a projection for the layout endpoint. */
  layout: Layout;
}
export const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-z0-9-]{1,64}$/.test(id);

export function panes<V>(node: PaneNode<V> | null): Pane<V>[] {
  if (!node) return [];
  return node.type === "pane"
    ? [node]
    : [...panes(node.first), ...panes(node.second)];
}
export function paneIds(node: PaneNode | null) {
  return panes(node).map((p) => p.id);
}
export function terminalPane(root: PaneNode | null, terminalId: string) {
  return panes(root).find(
    (p) => p.view.kind === "terminal" && p.view.terminalId === terminalId,
  );
}
export function createPane(
  view: ViewSpec,
  id: string = crypto.randomUUID(),
): Pane {
  return { type: "pane", id, view };
}

export function parseLayout(
  value: unknown,
  terminals: Pick<TerminalResource, "id">[],
): Layout | null {
  if (!value || typeof value !== "object") return null;
  const layout = value as Layout;
  const ids = new Set<string>();
  const attached = new Set<string>();
  let count = 0;
  function node(value: unknown, depth: number): PaneNode | null {
    if (!value || typeof value !== "object" || depth > 8) return null;
    const n = value as PaneNode;
    if (!validId(n.id) || ids.has(n.id)) return null;
    ids.add(n.id);
    // Pre-v4 layouts used the terminal resource ID as the leaf ID.
    const legacy = "type" in value && value.type === "terminal";
    if (legacy || n.type === "pane") {
      if (++count > MAX_PANES) return null;
      const view =
        n.type === "pane" ? n.view : { kind: "terminal", terminalId: n.id };
      if (view?.kind !== "terminal") return null;
      const { terminalId } = view;
      if (
        attached.has(terminalId) ||
        !terminals.some((t) => t.id === terminalId)
      )
        return null;
      attached.add(terminalId);
      return createPane({ kind: "terminal", terminalId }, n.id);
    }
    if (
      n.type !== "split" ||
      (n.axis !== "x" && n.axis !== "y") ||
      !Number.isFinite(n.ratio) ||
      n.ratio < 0.15 ||
      n.ratio > 0.85
    )
      return null;
    const first = node(n.first, depth + 1),
      second = node(n.second, depth + 1);
    return first && second
      ? { type: "split", id: n.id, axis: n.axis, ratio: n.ratio, first, second }
      : null;
  }
  const root = layout.root === null ? null : node(layout.root, 0);
  if (layout.root !== null && !root) return null;
  const leaves = paneIds(root);
  if (root ? !leaves.includes(layout.activeId!) : layout.activeId !== null)
    return null;
  if (
    layout.zoomedId !== null &&
    (layout.zoomedId !== layout.activeId || !leaves.includes(layout.zoomedId!))
  )
    return null;
  return { root, activeId: layout.activeId, zoomedId: layout.zoomedId };
}

export function replace<V>(
  node: PaneNode<V> | null,
  id: string,
  replacement: PaneNode<V> | null,
): PaneNode<V> | null {
  if (!node || node.id === id) return replacement;
  if (node.type === "pane") return node;
  const first = replace(node.first, id, replacement),
    second = replace(node.second, id, replacement);
  return first && second ? { ...node, first, second } : (first ?? second);
}
export function split<V>(
  root: PaneNode<V> | null,
  target: string | null,
  leaf: Pane<V>,
  axis: "x" | "y",
  splitId: string = crypto.randomUUID(),
): PaneNode<V> {
  if (!root) return leaf;
  const first = panes(root).find((p) => p.id === target);
  if (!first || !target) throw new Error("Missing split target");
  return replace(root, target, {
    type: "split",
    id: splitId,
    axis,
    ratio: 0.5,
    first,
    second: leaf,
  })!;
}

export interface PortForward {
  id: string;
  url: string;
}
export interface ServiceListener {
  id: string;
  sessionId: string;
  terminalId: string;
  processName: string;
  address: string;
  port: number;
  canForward: boolean;
  forward?: PortForward;
}

export interface PullSummary {
  title: string;
  headOid: string;
  state: "open" | "draft" | "merged" | "closed";
  review:
    "approved" | "changes requested" | "review required" | "none" | "unknown";
  checks: "passed" | "failed" | "pending" | "none" | "unknown";
}
export type PullObservations = Record<
  string,
  { value?: PullSummary; observedAt?: number; error?: boolean }
>;
export function pullUrl(input: unknown) {
  if (typeof input !== "string" || input.length > 240) return;
  const match =
    /^https:\/\/github\.com\/([\w-]+\/[\w-][\w.-]*)\/pull\/([1-9]\d*)\/?$/.exec(
      input.trim(),
    );
  if (!match || match[1].length > 200 || Number(match[2]) > 2147483647) return;
  const repo = match[1].toLowerCase();
  return {
    repo,
    number: Number(match[2]),
    url: "https://github.com/" + repo + "/pull/" + match[2],
  };
}
