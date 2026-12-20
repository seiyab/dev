import type { ServiceListener } from "@workbench/protocol";

export type ResourceStatus =
  | "attention"
  | "pending"
  | "success"
  | "active"
  | "inactive"
  | "completed"
  | "unknown";
export type ResourceAction =
  | { type: "open"; url: string }
  | { type: "copy"; text: string }
  | { type: "focus"; terminalId: string }
  | { type: "unlink"; url: string }
  | { type: "forward"; listenerId: string }
  | { type: "stop-forward"; forwardId: string };

export interface Resource {
  id: string;
  label: string;
  title: string;
  description: string;
  status: ResourceStatus;
  actions: ResourceAction[];
  observedAt?: number;
}

export function serviceResource(row: ServiceListener): Resource {
  const host =
    row.address === "::"
      ? "::1"
      : row.address === "0.0.0.0"
        ? "127.0.0.1"
        : row.address;
  const address =
    (host.includes(":") ? "[" + host + "]" : host) + ":" + row.port;
  const actions: ResourceAction[] = [];
  if (row.forward) actions.push({ type: "open", url: row.forward.url });
  actions.push(
    { type: "focus", terminalId: row.terminalId },
    { type: "copy", text: address },
  );
  if (row.forward)
    actions.push({ type: "stop-forward", forwardId: row.forward.id });
  else if (row.canForward)
    actions.push({ type: "forward", listenerId: row.id });
  return {
    id: row.id,
    label: ":" + row.port,
    title: row.processName,
    status: "active",
    description: address,
    actions,
  };
}
