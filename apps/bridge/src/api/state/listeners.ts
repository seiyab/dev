import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir, readlink } from "node:fs/promises";
import { promisify } from "node:util";
import type { ServiceListener, TerminalResource } from "@workbench/protocol";

const run = promisify(execFile);

export function listeningSockets(table: string) {
  return table
    .trim()
    .split("\n")
    .flatMap((line) => {
      const fields = line.trim().split(/\s+/);
      if (fields[3] !== "0A" || !fields[9] || fields[9] === "0") return [];
      const [hex, p] = fields[1].split(":");
      const bytes = Buffer.from(hex, "hex").swap32();
      const address =
        bytes.length === 4
          ? bytes.join(".")
          : bytes.every((b) => !b)
            ? "::"
            : bytes.toString("hex") === "00000000000000000000000000000001"
              ? "::1"
              : bytes.toString("hex").match(/.{4}/g)!.join(":");
      return [{ address, port: parseInt(p, 16), inode: fields[9] }];
    });
}

interface ProcessInfo {
  pid: string;
  parent: string;
  start: string;
  name: string;
}

async function processInfo(pid: string): Promise<ProcessInfo> {
  const stat = await readFile("/proc/" + pid + "/stat", "utf8");
  const end = stat.lastIndexOf(")");
  const fields = stat.slice(end + 2).split(" ");
  return {
    pid,
    parent: fields[1],
    start: fields[19],
    name: stat.slice(stat.indexOf("(") + 1, end),
  };
}

export async function discover(
  socket: string,
  terminals: TerminalResource[],
): Promise<ServiceListener[]> {
  const started = new Map(
    terminals.filter((t) => t.started).map((t) => [t.id, t]),
  );
  if (!started.size) return [];
  const { stdout } = await run(
    "tmux",
    ["-L", socket, "list-panes", "-a", "-F", "#{session_name}\t#{pane_pid}"],
    { timeout: 1500 },
  );
  const panePids = new Map<string, TerminalResource>();
  for (const row of stdout.trim().split("\n")) {
    const [name, pid] = row.split("\t");
    const terminal = started.get(name);
    if (terminal) panePids.set(pid, terminal);
  }
  if (!panePids.size) return [];
  // tmux reports local PIDs. procfs may be mounted in an outer PID namespace.
  const roots = new Map<string, TerminalResource>();
  const ns = await readlink("/proc/self/ns/pid");
  const nested = (await readlink("/proc/self")) !== String(process.pid);
  const tables = await Promise.all(
    ["tcp", "tcp6"].map((name) =>
      readFile("/proc/net/" + name, "utf8").catch((error) => {
        if (error.code === "ENOENT" && name === "tcp6") return "";
        throw error;
      }),
    ),
  );
  const sockets = tables.flatMap(listeningSockets);
  // A second socket on the same loopback target makes routing ambiguous.
  const eligible = (address: string, port: number) => {
    const binds = address.includes(":")
      ? ["::", "::1"]
      : ["0.0.0.0", "127.0.0.1"];
    return (
      binds.includes(address) &&
      sockets.filter((s) => s.port === port && binds.includes(s.address))
        .length === 1
    );
  };
  const processes = new Map<string, ProcessInfo>();
  for (const pid of await readdir("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const info = await processInfo(pid).catch(() => undefined);
    if (!info) continue;
    processes.set(pid, info);
    if (
      nested &&
      (await readlink("/proc/" + pid + "/ns/pid").catch(() => "")) !== ns
    )
      continue;
    const localPid = nested
      ? (await readFile("/proc/" + pid + "/status", "utf8").catch(() => ""))
          .match(/^NSpid:.+$/m)?.[0]
          .trim()
          .split(/\s+/)
          .at(-1)
      : pid;
    const terminal = localPid && panePids.get(localPid);
    if (terminal) roots.set(pid, terminal);
  }
  function owner(pid: string) {
    for (let i = 0; i < processes.size; i++) {
      const root = roots.get(pid);
      if (root) return root;
      const info = processes.get(pid);
      if (!info) return;
      pid = info.parent;
    }
  }
  const found = new Map<string, ServiceListener | null>();
  for (const proc of processes.values()) {
    const terminal = owner(proc.pid);
    if (!terminal) continue;
    const path = "/proc/" + proc.pid + "/fd/";
    const fds = await readdir(path).catch(() => []);
    for (let i = 0; i < fds.length; i += 32) {
      const links = await Promise.all(
        fds.slice(i, i + 32).map((fd) => readlink(path + fd).catch(() => "")),
      );
      for (const link of links) {
        if (!link.startsWith("socket:[")) continue;
        const s = sockets.find((x) => link === "socket:[" + x.inode + "]");
        if (!s) continue;
        const { address, port, inode } = s;
        const previous = found.get(inode);
        if (previous !== undefined) {
          if (previous?.terminalId !== terminal.id) found.set(inode, null);
          continue;
        }
        const id = createHash("sha256")
          .update(
            JSON.stringify([
              terminal.id,
              inode,
              address,
              port,
              proc.pid,
              proc.start,
            ]),
          )
          .digest("hex");
        found.set(inode, {
          id,
          address,
          port,
          processName: proc.name,
          sessionId: terminal.sessionId,
          terminalId: terminal.id,
          canForward:
            eligible(address, port) &&
            !/^(postgres|redis-server|mysqld|mariadbd|mongod|sshd|memcached)$/i.test(
              proc.name,
            ),
        });
      }
    }
  }
  return [...found.values()]
    .filter((x) => x !== null)
    .sort((a, b) => a.port - b.port);
}
