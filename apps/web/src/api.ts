import { client, AuthenticationError, checkedFetch } from "./client.js";
export { AuthenticationError } from "./client.js";
import { pullUrl } from "@workbench/protocol";
import { ecq } from "@seiyab/ecq";
import { mutationOptions } from "@tanstack/preact-query";
import type {
  Layout,
  LinkSessionPullRequest,
  UnlinkSessionPullRequest,
  DeleteSessionRequest,
  TerminalResource,
  WorkspaceState,
} from "@workbench/protocol";

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await checkedFetch(path, options);
  return response.json() as Promise<T>;
}

export const queries = ecq.client(
  {
    workspace: {
      get: client.workspace.$get,
      directories: client.workspace.directories.$get,
    },
    sessions: { branches: client.sessions.branches.$get },
    agents: { get: client.agents.$get },
    resources: {
      get: client.resources.$get,
      pulls: client.resources.pulls.$get,
    },
  },
  { key: "workbench" },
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
    client.setQueryData<WorkspaceState>(
      queries.workspace.get().queryKey,
      (state) =>
        state ? { ...state, terminals: [...state.terminals, terminal] } : state,
    );
    return client.invalidateQueries({
      queryKey: ecq.keyOf(queries.workspace.get),
    });
  },
});

export const deleteTerminalMutationOptions = mutationOptions({
  mutationFn: (id: string) =>
    request<WorkspaceState>(`/api/terminals/${id}`, { method: "DELETE" }),
  onSuccess: (result, _variables, _onMutateResult, { client }) => {
    client.setQueryData<WorkspaceState>(
      queries.workspace.get().queryKey,
      (state) => (state ? { ...state, terminals: result.terminals } : state),
    );
    return client.invalidateQueries({
      queryKey: ecq.keyOf(queries.workspace.get),
    });
  },
});

function workspaceMutation<T>(
  mutationFn: (input: T) => Promise<WorkspaceState>,
) {
  return mutationOptions({
    mutationFn,
    onSuccess: async (state, _variables, _onMutateResult, { client }) => {
      await client.cancelQueries({
        queryKey: ecq.keyOf(queries.workspace.get),
      });
      client.setQueryData(queries.workspace.get().queryKey, state);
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
type CreateSessionRequest = Parameters<typeof client.sessions.$post>[0]["json"];
type SelectSessionRequest = Parameters<
  (typeof client.sessions)[":id"]["select"]["$post"]
>[0]["json"];

export const createSessionMutationOptions = workspaceMutation(
  (body: CreateSessionRequest) => client.sessions.$post({ json: body }),
);
export const selectSessionMutationOptions = workspaceMutation(
  ({ id, ...body }: SelectSessionRequest & { id: string }) =>
    client.sessions[":id"].select.$post({ param: { id }, json: body }),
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
