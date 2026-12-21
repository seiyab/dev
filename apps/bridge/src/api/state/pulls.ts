import {
  pullUrl,
  type PullObservations,
  type PullSummary,
  type WorkSession,
} from "@workbench/protocol";
import { brokerClient } from "../../../../git-broker/src/client.js";

async function read(url: string): Promise<PullSummary> {
  const item = pullUrl(url)!;
  return brokerClient(item.repo)("/pulls/" + item.number);
}
export interface PullCache {
  refresh(url: string): Promise<PullSummary | undefined>;
  remember(url: string, value?: PullSummary): void;
  snapshot(): PullObservations;
}

export function pullCache(
  sessions: () => WorkSession[],
  fetchPull = read,
): PullCache {
  const observations: PullObservations = {};
  const due = new Map<string, number>();
  const pending = new Map<string, Promise<PullSummary | undefined>>();
  function refresh(url: string) {
    const existing = pending.get(url);
    if (existing) return existing;
    const task = fetchPull(url)
      .catch(() => undefined)
      .finally(() => pending.delete(url));
    pending.set(url, task);
    return task;
  }
  function remember(url: string, value?: PullSummary) {
    if (!sessions().some((s) => !s.archived && s.pulls.includes(url))) return;
    observations[url] = value
      ? { value, observedAt: Date.now() }
      : { error: true };
    due.set(url, Date.now() + 60000);
  }
  return {
    refresh,
    remember,
    snapshot() {
      const urls = new Set(
        sessions()
          .filter((s) => !s.archived)
          .flatMap((s) => s.pulls),
      );
      for (const url of due.keys())
        if (!urls.has(url)) {
          due.delete(url);
          delete observations[url];
        }
      for (const url of urls) {
        if (pending.size >= 2) break;
        if (!pending.has(url) && (due.get(url) ?? 0) <= Date.now())
          void refresh(url).then((value) => remember(url, value));
      }
      return Object.fromEntries(
        [...urls].map((url) => [url, observations[url] ?? {}]),
      );
    },
  };
}
