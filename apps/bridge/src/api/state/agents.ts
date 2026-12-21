import { execFile } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { promisify } from "node:util";
import type { AgentStatus, TerminalResource } from "@workbench/protocol";

const run = promisify(execFile);

// Match the PTY device itself so PID and devpts namespaces do not affect identity.
async function terminalDevice(path: string) {
  try {
    const device = await stat(path);
    if (device.isCharacterDevice()) return `${device.dev}:${device.ino}`;
  } catch {
    // The terminal may have closed during the snapshot.
  }
}

async function foregroundCodexDevice(pid: string) {
  try {
    const process = await readFile(`/proc/${pid}/stat`, "utf8");
    const end = process.lastIndexOf(")");
    if (process.slice(process.indexOf("(") + 1, end) !== "codex") return;
    // The npm launcher runs Codex as a child in the foreground job's group.
    const [state, , group, , , foreground] = process.slice(end + 2).split(" ");
    if (state !== "Z" && group === foreground)
      return terminalDevice(`/proc/${pid}/fd/0`);
  } catch {
    // The process may have exited during the snapshot.
  }
}

export interface AgentMonitor {
  get(): Promise<AgentStatus[]>;
  close(): void;
}

export function monitorAgents(
  socket: string,
  terminals: () => TerminalResource[],
): AgentMonitor {
  let statuses: AgentStatus[] = [];
  let pending: Promise<void> | undefined;
  async function sample() {
    const observed = new Map(
      statuses.map((status) => [status.terminalId, status]),
    );
    statuses = [];
    const resources = terminals().filter((terminal) => terminal.started);
    if (!resources.length) return;
    try {
      const { stdout } = await run(
        "tmux",
        [
          "-L",
          socket,
          "list-panes",
          "-a",
          "-F",
          "#{session_name}\t#{pane_tty}\t#{pane_id}\t#{pane_title}",
        ],
        { timeout: 1000 },
      );
      const panes = stdout.split("\n").flatMap((line) => {
        const [id, tty = "", paneId = "", title = ""] = line.split("\t");
        const terminal = resources.find((resource) => resource.id === id);
        return terminal &&
          /^\/dev\/pts\/\d+$/.test(tty) &&
          /^%\d+$/.test(paneId)
          ? [{ terminal, tty, paneId, title }]
          : [];
      });
      if (!panes.length) return;
      const pids = (await readdir("/proc")).filter((pid) => /^\d+$/.test(pid));
      const codexDevices = new Set(
        await Promise.all(pids.map(foregroundCodexDevice)),
      );
      codexDevices.delete(undefined);
      if (!codexDevices.size) return;
      const now = Date.now();
      statuses = (
        await Promise.all(
          panes.map(async ({ terminal, tty, paneId, title }) => {
            if (!codexDevices.has(await terminalDevice(tty))) return;
            let state: AgentStatus["state"] | undefined;
            if (/^\[\s*[!.]\s*\] Action Required(?: \||$)/.test(title)) {
              state = "needs-input";
            } else {
              // Interactive questions in the composer can appear without an approval title.
              const { stdout: screen } = await run(
                "tmux",
                ["-L", socket, "capture-pane", "-p", "-t", paneId],
                { timeout: 1000 },
              ).catch(() => ({ stdout: "" }));
              const footer = screen.trimEnd().split("\n").slice(-6).join("\n");
              if (/\benter to submit (?:answer|all)\b/i.test(footer))
                state = "needs-input";
              else if (/^(?:● )?[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏](?: |$)/.test(title))
                state = "working";
            }
            if (!state) return;
            const previous = observed.get(terminal.id);
            return {
              terminalId: terminal.id,
              sessionId: terminal.sessionId,
              state,
              since: previous?.state === state ? previous.since : now,
            };
          }),
        )
      ).filter((status) => status !== undefined);
    } catch {
      // A missing tmux server or unavailable process data makes status unknown.
    }
  }

  function refresh() {
    return (pending ??= sample().finally(() => {
      pending = undefined;
    }));
  }
  const timer = setInterval(() => {
    void refresh();
  }, 2000);
  timer.unref();
  return {
    async get() {
      await refresh();
      return statuses;
    },
    close: () => clearInterval(timer),
  };
}
