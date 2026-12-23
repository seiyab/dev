import { pullUrl } from "@workbench/protocol";
import { ecq } from "@seiyab/ecq";
import { mutationOptions } from "@tanstack/preact-query";
import type {
  AgentStatus,
  DirectoryChoice,
  PullObservations,
  ServiceListener,
  Layout,
  LinkSessionPullRequest,
  UnlinkSessionPullRequest,
  CreateSessionRequest,
  SelectSessionRequest,
  DeleteSessionRequest,
  TerminalResource,
  WorkspaceState,
} from "@workbench/protocol";

export class AuthenticationError extends Error {
  constructor() {
    super("Authentication expired");
  }
}

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(path, options);
  if (response.status === 401) throw new AuthenticationError();
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<T>;
}

export const workspaceQuery = ecq.query(
  () => request<WorkspaceState>("/api/workspace"),
  { key: "workspace" },
);

export const resourcesQuery = ecq.query(
  () => request<{ listeners: ServiceListener[] }>("/api/resources"),
  { key: "resources" },
);

export const pullsQuery = ecq.query(
  () =>
    request<{
      observations: PullObservations;
      linkVersion: string;
    }>("/api/resources/pulls"),
  { key: "pulls" },
);

export const agentsQuery = ecq.query(
  () => request<AgentStatus[]>("/api/agents"),
  { key: "agents" },
);

export const authSessionQuery = ecq.query(
  async () => {
    try {
      await request<unknown>("/api/auth/session");
      return true;
    } catch (error) {
      if (error instanceof AuthenticationError) return false;
      throw new Error("Bridge unavailable");
    }
  },
  { key: "authSession" },
);

export const loginMutationOptions = mutationOptions({
  mutationFn: async (key: string) => {
    let response: Response;
    try {
      response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
    } catch {
      throw new Error("Bridge unavailable");
    }
    if (!response.ok) throw new Error(await response.text());
  },
  onSuccess: (_data, _variables, _onMutateResult, { client }) => {
    client.setQueryData(authSessionQuery().queryKey, true);
  },
});

export const saveLayoutMutationOptions = mutationOptions({
  mutationFn: ({
    layout,
    revision,
    sessionId,
  }: {
    layout: Layout;
    revision: number;
    sessionId: string | null;
  }) =>
    request<WorkspaceState>("/api/layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, layout, sessionId }),
      keepalive: true,
    }),
});

export const createTerminalMutationOptions = mutationOptions({
  mutationFn: (sessionId: string | null) =>
    request<TerminalResource>("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    }),
  onSuccess: (terminal, _variables, _onMutateResult, { client }) => {
    // Keep confirmed resources available even if the subsequent refresh fails.
    client.setQueryData<WorkspaceState>(workspaceQuery().queryKey, (state) =>
      state ? { ...state, terminals: [...state.terminals, terminal] } : state,
    );
    return client.invalidateQueries({
      queryKey: ecq.keyOf(workspaceQuery),
    });
  },
});

export const deleteTerminalMutationOptions = mutationOptions({
  mutationFn: (id: string) =>
    request<WorkspaceState>(`/api/terminals/${id}`, { method: "DELETE" }),
  onSuccess: (result, _variables, _onMutateResult, { client }) => {
    client.setQueryData<WorkspaceState>(workspaceQuery().queryKey, (state) =>
      state ? { ...state, terminals: result.terminals } : state,
    );
    return client.invalidateQueries({
      queryKey: ecq.keyOf(workspaceQuery),
    });
  },
});

function workspaceMutation<T>(
  mutationFn: (input: T) => Promise<WorkspaceState>,
) {
  return mutationOptions({
    mutationFn,
    onSuccess: async (state, _variables, _onMutateResult, { client }) => {
      await client.cancelQueries({ queryKey: ecq.keyOf(workspaceQuery) });
      client.setQueryData(workspaceQuery().queryKey, state);
    },
  });
}
function sendWorkspaceRequest(
  path: string,
  method: "POST" | "DELETE",
  body: object,
) {
  return request<WorkspaceState>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
export const createSessionMutationOptions = workspaceMutation(
  (body: CreateSessionRequest) =>
    sendWorkspaceRequest("/api/sessions", "POST", body),
);
export const selectSessionMutationOptions = workspaceMutation(
  ({ id, ...body }: SelectSessionRequest & { id: string }) =>
    sendWorkspaceRequest("/api/sessions/" + id + "/select", "POST", body),
);
export const deleteSessionMutationOptions = workspaceMutation(
  ({ id, ...body }: DeleteSessionRequest & { id: string }) =>
    sendWorkspaceRequest("/api/sessions/" + id, "DELETE", body),
);
export const linkSessionPullMutationOptions = workspaceMutation(
  ({ id, ...body }: LinkSessionPullRequest & { id: string }) =>
    sendWorkspaceRequest("/api/sessions/" + id + "/pulls", "POST", body),
);
export const unlinkSessionPullMutationOptions = workspaceMutation(
  ({
    id,
    url,
    ...body
  }: UnlinkSessionPullRequest & { id: string; url: string }) => {
    const item = pullUrl(url);
    if (!item) throw new Error("Invalid pull request URL");
    return sendWorkspaceRequest(
      `/api/sessions/${id}/pulls/${item.repo}/${item.number}`,
      "DELETE",
      body,
    );
  },
);

export const directoryQuery = ecq.query(
  (path: string) =>
    request<DirectoryChoice[]>(
      "/api/workspace/directories?q=" + encodeURIComponent(path),
    ),
  { key: "directories" },
);
export const branchesQuery = ecq.query(
  (id: string) =>
    request<Record<string, string>>(
      "/api/sessions/branches?id=" + encodeURIComponent(id),
    ),
  { key: "branches" },
);
