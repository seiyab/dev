import { useQuery } from "@tanstack/preact-query";
import { pullUrl, type PullObservations } from "@workbench/protocol";
import { request } from "./api.js";
export function usePulls(enabled: boolean) {
  const query = useQuery({
    queryKey: ["pulls"],
    queryFn: () => request<PullObservations>("/api/resources/pulls"),
    enabled,
    refetchInterval: 5000,
    retry: false,
    gcTime: 0,
  });
  return (urls: string[]) =>
    urls
      .map((url) => {
        const item = pullUrl(url)!;
        const observation = query.data?.[url];
        const value = observation?.value;
        const stale =
          !!observation?.observedAt &&
          Date.now() - observation.observedAt > 180000;
        let status =
          query.isError || observation?.error
            ? "Status unavailable"
            : stale
              ? "Status stale"
              : "Checking…";
        let rank = 4;
        if (value && !stale && !query.isError) {
          const active = value.state === "open" || value.state === "draft";
          const review =
            value.review === "unknown"
              ? "Review unknown"
              : value.review === "none"
                ? "No review decision"
                : value.review;
          const checks =
            value.checks === "none" ? "No checks" : "CI " + value.checks;
          status = active
            ? [value.state, review, checks].join(" · ")
            : value.state;
          rank = !active
            ? 4
            : value.review === "changes requested"
              ? 0
              : value.checks === "failed"
                ? 1
                : value.state === "open" &&
                    (value.review === "review required" ||
                      value.checks === "pending")
                  ? 2
                  : 3;
        }
        return {
          ...item,
          label: item.repo + " #" + item.number,
          title: value?.title,
          status,
          rank,
          observedAt: observation?.observedAt,
        };
      })
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.repo.localeCompare(b.repo) ||
          a.number - b.number,
      );
}
