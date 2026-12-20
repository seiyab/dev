import { useEffect } from "preact/hooks";
import { ecq } from "@seiyab/ecq";
import { useQuery, useQueryClient } from "@tanstack/preact-query";
import {
  pullUrl,
  type PullObservations,
  type PullSummary,
  linkVersion,
  type WorkspaceState,
} from "@workbench/protocol";
import { pullsQuery, workspaceQuery } from "./api.js";
import type { Resource, ResourceStatus } from "./resource.js";

export type PullStatusQuery = { data?: PullObservations; isError: boolean };
export function usePullObservations(enabled: boolean): PullStatusQuery {
  const client = useQueryClient();
  const query = useQuery({
    ...pullsQuery(),
    enabled,
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  });
  const version = query.data?.linkVersion;
  useEffect(() => {
    if (version === undefined) return;
    const workspace = client.getQueryState<WorkspaceState>(
      workspaceQuery().queryKey,
    );
    // Ignore a poll superseded by a local edit or workspace refresh.
    if (!workspace?.data || workspace.dataUpdatedAt > query.dataUpdatedAt)
      return;
    if (linkVersion(workspace.data.sessions) !== version)
      void client.invalidateQueries(
        { queryKey: ecq.keyOf(workspaceQuery) },
        { cancelRefetch: false },
      );
  }, [client, version, query.dataUpdatedAt]);
  return { data: query.data?.observations, isError: query.isError };
}

function pullStatus(p?: PullSummary): [status: ResourceStatus, rank: number] {
  if (!p) return ["unknown", 4];
  if (p.state === "merged") return ["completed", 4];
  if (p.state === "closed") return ["inactive", 4];
  if (p.review === "changes requested") return ["attention", 0];
  if (p.checks === "failed") return ["attention", 1];
  if (p.state === "draft") return ["inactive", 4];
  if (p.review === "review required" || p.checks === "pending")
    return ["pending", 2];
  if (p.review === "unknown" || p.checks === "unknown") return ["unknown", 4];
  if (p.review === "approved" && p.checks === "passed") return ["success", 3];
  return ["active", 3];
}

function describe(p: PullSummary) {
  if (p.state === "merged" || p.state === "closed") return p.state;
  const review =
    p.review === "unknown"
      ? "Review unknown"
      : p.review === "none"
        ? "No review decision"
        : p.review;
  const checks = p.checks === "none" ? "No checks" : "CI " + p.checks;
  return [p.state, review, checks].join(" · ");
}

function summarize(
  observation: PullObservations[string] | undefined,
  failed: boolean,
  archived: boolean,
  now: number,
) {
  if (archived) return "Refresh paused";
  if (failed || observation?.error) return "Status unavailable";
  if (!observation?.value) return "Checking…";
  if (!observation.observedAt || now - observation.observedAt > 180000)
    return "Status stale";
  return observation.value;
}

export function pullResources(
  urls: string[],
  query: PullStatusQuery,
  archived = false,
  now = Date.now(),
): Resource[] {
  const items = urls.map((url) => pullUrl(url)!);
  const multiple = new Set(items.map((item) => item.repo)).size > 1;
  return items
    .map(({ url, repo, number }) => {
      const observation = query.data?.[url];
      const result = summarize(observation, query.isError, archived, now);
      const pull = typeof result === "string" ? undefined : result;
      const [status, rank] = pullStatus(pull);
      const resource: Resource = {
        id: url,
        label: (multiple ? repo + " " : "") + "#" + number,
        title: [repo, observation?.value?.title].filter(Boolean).join(" · "),
        status,
        description: typeof result === "string" ? result : describe(result),
        observedAt: observation?.observedAt,
        actions: [
          { type: "open", url },
          { type: "copy", text: url },
          { type: "unlink", url },
        ],
      };
      return { resource, rank, repo, number };
    })
    .sort(
      (a, b) =>
        a.rank - b.rank || a.repo.localeCompare(b.repo) || a.number - b.number,
    )
    .map((item) => item.resource);
}
