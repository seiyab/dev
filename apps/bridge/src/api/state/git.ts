import { execFile } from "node:child_process";
import { promisify } from "node:util";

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
