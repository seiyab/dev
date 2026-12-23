import { execFile } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { relative, resolve, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { DirectoryChoice, WorkspaceState } from "@workbench/protocol";

export function canonical(root: string, input: string) {
  try {
    const directory = realpathSync(resolve(root, input));
    const path = relative(root, directory);
    if (
      path !== ".." &&
      !path.startsWith("../") &&
      !isAbsolute(path) &&
      statSync(directory).isDirectory()
    )
      return directory;
  } catch {
    // Missing, inaccessible or dangling path.
  }
}

const run = promisify(execFile);
async function branch(directory: string) {
  async function git(...args: string[]) {
    const result = await run("git", args, {
      cwd: directory,
      timeout: 1500,
      maxBuffer: 8192,
    });
    return result.stdout.trim();
  }
  try {
    return await git("symbolic-ref", "--quiet", "--short", "HEAD");
  } catch (error) {
    if ((error as { code?: number }).code === 1)
      return git("rev-parse", "--short", "HEAD").catch(() => undefined);
  }
}

// Limit simultaneous Git processes even for a full session list.
export async function branches(paths: string[]) {
  const result: Record<string, string | undefined> = {};
  const pending = new Set(paths).values();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const path of pending) result[path] = await branch(path);
    }),
  );
  return result;
}

export async function choices(
  root: string,
  state: WorkspaceState,
  query: string,
) {
  const rows = new Map<string, DirectoryChoice>();
  function add(input: string, recent = false) {
    const directory = canonical(root, input);
    if (!directory || rows.has(directory)) return;
    const open = state.sessions.some((s) => s.directory === directory);
    if (recent && open && !query) return;
    rows.set(directory, {
      directory,
      path: relative(root, directory) || ".",
      recent,
      open,
    });
  }
  if (query) add(query);
  for (const path of state.recentDirectories ?? []) {
    if (
      (relative(root, path) || ".").toLowerCase().includes(query.toLowerCase())
    )
      add(path, !query);
  }
  const slash = query.lastIndexOf("/");
  const parent = canonical(root, query.slice(0, slash + 1));
  const prefix = query.slice(slash + 1).toLowerCase();
  if (parent) {
    const entries = await readdir(parent, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (rows.size >= 40) break;
      if (
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        entry.name.toLowerCase().startsWith(prefix) &&
        (!entry.name.startsWith(".") || prefix.startsWith("."))
      )
        add(join(parent, entry.name));
    }
  }
  if (!query) add(root);
  const refs = await branches([...rows.keys()]);
  return [...rows.values()].map((row) => ({
    ...row,
    branch: refs[row.directory],
  }));
}
