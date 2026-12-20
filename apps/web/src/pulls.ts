import { useQuery } from "@tanstack/preact-query";
import {
  pullUrl,
  type PullObservations,
  type PullSummary,
  type WorkSession,
} from "@workbench/protocol";
import { pullsQuery } from "./api.js";
import type { Resource, ResourceStatus } from "./resource.js";

export function usePullObservations(enabled: boolean) {
  const query = useQuery({
    ...pullsQuery(),
    enabled,
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  });
  return {
    data: query.data?.observations,
    isError: query.isError,
    links: query.data?.links,
  };
}

export function latestLinks(
  session: Pick<WorkSession, "id" | "pulls" | "linkRevision">,
  query: ReturnType<typeof usePullObservations>,
) {
  const fresh = query.links?.[session.id];
  return fresh && fresh.linkRevision > session.linkRevision ? fresh : session;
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
  query: { data?: PullObservations; isError: boolean },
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
