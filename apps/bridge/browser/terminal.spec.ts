import { test, expect, type Page } from "@playwright/test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  copyFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { startBridge, type Bridge } from "#src/api/server.js";

let bridge: Bridge;
let dir: string;
let tmuxSocket: string;
let errors: string[];

test.beforeEach(async ({ page }) => {
  dir = mkdtempSync(join(tmpdir(), "wb-browser-"));
  tmuxSocket = `wb-browser-${process.pid}`;
  bridge = startBridge({
    hostname: "127.0.0.1",
    port: 3173,
    forwardPort: 3174,
    origin: "http://127.0.0.1:3173",
    stateDir: dir,
    workspaceDir: dir,
    webRoot: resolve("apps/web/dist"),
    shell: "/bin/bash",
    tmuxSocket,
  });
  await once(bridge.server, "listening");
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://127.0.0.1:3173");
  await page
    .getByLabel("Access key")
    .fill(readFileSync(join(dir, "access-key"), "utf8").trim());
  await page.getByRole("button", { name: "Open terminal" }).click();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
});
test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  try {
    execFileSync("tmux", ["-L", tmuxSocket, "kill-server"], {
      stdio: "ignore",
    });
  } catch {
    /* Already exited. */
  }
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});
async function command(page: Page, text: string) {
  await page.locator("[data-active='true'] .xterm-helper-textarea").focus();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}
async function prefix(page: Page, key: string) {
  await page.keyboard.press("Control+g");
  await page.keyboard.press(key);
}
async function splitTerminal(page: Page, key: "%" | '"') {
  await prefix(page, key);
  await page.keyboard.press("t");
  await expect(page.getByRole("dialog", { name: "Open view" })).toHaveCount(0);
}
async function saved(page: Page) {
  await expect(page.locator("[data-layout-status]")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

test("Escape and Ctrl-[ dismiss workbench dialogs and restore terminal focus", async ({
  page,
}) => {
  const terminal = page.locator("[data-active='true'] textarea");
  for (const shortcut of ["?", "d", "i"]) {
    for (const key of ["Control+[", "Escape"]) {
      await prefix(page, shortcut);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      if (shortcut !== "i")
        await expect(dialog.getByRole("textbox")).toBeFocused();
      await page.keyboard.press(key);
      await expect(dialog).toHaveCount(0);
      await expect(terminal).toBeFocused();
    }
  }
});

test("compact status bar keeps terminal geometry stable across command modes", async ({
  page,
}) => {
  const bar = page.locator("[data-layout-status]");
  const terminal = page.locator(".xterm");
  await expect(bar).toHaveCSS("height", "22px");
  await expect(bar).toContainText("Default");
  const bounds = await terminal.boundingBox();
  expect(bounds!.height).toBeGreaterThan(700);
  await page.keyboard.press("Control+g");
  await expect(bar).toContainText("split");
  expect(await terminal.boundingBox()).toEqual(bounds);
  await page.keyboard.press("Escape");
  await bar.getByRole("button", { name: /Help/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await bar.getByRole("button", { name: /Default/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("sign in, type, resize, reload, and detach a persistent shell", async ({
  page,
}, testInfo) => {
  await command(
    page,
    "export WB_BROWSER=preserved; printf 'BROWSER_%s\\n' ready",
  );
  await expect(page.locator(".xterm-rows")).toContainText("BROWSER_ready");
  await page.setViewportSize({ width: 800, height: 600 });
  await command(page, "stty size");
  await expect(page.locator(".xterm-rows")).toContainText(/\d+ \d+/);
  await page.reload();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  await command(page, "printf 'RELOAD_%s\\n' \"$WB_BROWSER\"");
  await expect(page.locator(".xterm-rows")).toContainText("RELOAD_preserved");
  await prefix(page, "?");
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(
    page.locator("[data-pane-id]").getByRole("status"),
  ).toContainText("shell is still running");
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  await page.screenshot({ path: testInfo.outputPath("terminal.png") });
});

test("tmux pane history is available after browser reload", async ({
  page,
}) => {
  await command(
    page,
    "printf 'RETAINED_%s\\n' output; seq 1 200; printf 'CURRENT_%s\\n' output",
  );
  const rows = page.locator(".xterm-rows");
  await expect(rows).toContainText("CURRENT_output");
  await page.reload();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  await expect(rows).toContainText("CURRENT_output");
  await expect(rows).not.toContainText("RETAINED_output");

  await prefix(page, "[");
  await expect(rows).toContainText(/\[0\/\d+\]/);
  await page.keyboard.press("g");
  await expect(rows).toContainText("RETAINED_output");
  await page.keyboard.press("q");
  await expect(rows).toContainText("CURRENT_output");
});

test("keyboard splits preserve independent shells, focus, resize, zoom, and saved layout", async ({
  page,
}, testInfo) => {
  const firstId = await page
    .locator("[data-active='true']")
    .getAttribute("data-pane-id");
  const first = page.locator(`[data-pane-id="${firstId}"]`);
  await command(page, "export WB_PANE=first");
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  const secondId = await page
    .locator("[data-active='true']")
    .getAttribute("data-pane-id");
  await command(page, "export WB_PANE=second");
  await prefix(page, "h");
  await expect(first).toHaveAttribute("data-active", "true");
  await expect(first.locator("textarea")).toBeFocused();
  await command(page, "printf 'PANE_%s\\n' \"$WB_PANE\"");
  await expect(first.locator(".xterm-rows")).toContainText("PANE_first");
  const originalWidth = (await first.boundingBox())!.width;
  await prefix(page, "L");
  await expect(page.locator("[data-layout-status]")).toContainText(
    "Resize mode",
  );
  await expect
    .poll(async () => (await first.boundingBox())!.width)
    .toBeGreaterThan(originalWidth);
  const wider = (await first.boundingBox())!.width;
  await page.keyboard.press("l");
  await expect
    .poll(async () => (await first.boundingBox())!.width)
    .toBeGreaterThan(wider);
  await page.keyboard.press("Escape");
  await prefix(page, "l");
  await expect(page.locator("[data-active='true']")).toHaveAttribute(
    "data-pane-id",
    secondId!,
  );
  await splitTerminal(page, '"');
  await expect(page.locator("[data-pane-id]")).toHaveCount(3);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await prefix(page, "k");
  await expect(page.locator("[data-active='true']")).toHaveAttribute(
    "data-pane-id",
    secondId!,
  );
  await command(page, "printf 'PANE_%s\\n' \"$WB_PANE\"");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "PANE_second",
  );
  await prefix(page, "z");
  await expect(page.locator("[data-pane-id]:visible")).toHaveCount(1);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await prefix(page, "z");
  await expect(page.locator("[data-pane-id]:visible")).toHaveCount(3);
  await saved(page);
  const ids = await page
    .locator("[data-pane-id]")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-pane-id")));
  await page.reload();
  await expect(page.locator("[data-pane-id]")).toHaveCount(3);
  await expect(page.locator("[data-pane-id] [role=status]")).toHaveText([
    "Connected",
    "Connected",
    "Connected",
  ]);
  expect(
    await page
      .locator("[data-pane-id]")
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-pane-id"))),
  ).toEqual(ids);
  await expect(page.locator("[data-active='true']")).toHaveAttribute(
    "data-pane-id",
    secondId!,
  );
  expect((await first.boundingBox())!.width).toBeGreaterThan(originalWidth);
  await page.screenshot({ path: testInfo.outputPath("panes.png") });
  // Capture Ctrl-g in a shell builtin to verify literal passthrough and swallowing invalid commands.
  await command(page, `IFS= read -rsn1 key; printf 'KEY_%d\\n' "'$key"`);
  await prefix(page, "q");
  await expect(page.locator("[data-layout-status]")).toContainText(
    "Unknown workbench command",
  );
  await prefix(page, "Control+g");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "KEY_7",
  );
});

test("closing and reopening panes preserves their terminals, including closing the last pane", async ({
  page,
}) => {
  await command(page, "export WB_DETACHED=alive");
  await prefix(page, "x");
  await expect(page.locator("[data-pane-id]")).toHaveCount(0);
  await saved(page);
  await prefix(page, "d");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByRole("textbox").press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  await command(page, "printf 'DETACHED_%s\\n' \"$WB_DETACHED\"");
  await expect(page.locator(".xterm-rows")).toContainText("DETACHED_alive");
  await prefix(page, "?");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-active='true'] textarea")).toBeFocused();
});

test("nvim keeps an unsaved buffer across splits and browser reload", async ({
  page,
}) => {
  await command(page, "nvim --clean -n");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "NVIM",
  );
  await page.keyboard.press("i");
  await page.keyboard.type("workbench-unsaved-buffer");
  await page.keyboard.press("Escape");
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await prefix(page, "h");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "workbench-unsaved-buffer",
  );
  await saved(page);
  await page.reload();
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "workbench-unsaved-buffer",
  );
  await page.keyboard.type(":q!");
  await page.keyboard.press("Enter");
  await expect(
    page.locator("[data-active='true'] .xterm-rows"),
  ).not.toContainText("workbench-unsaved-buffer");
});

test("a layout conflict preserves the saved layout and keeps local focus accurate", async ({
  page,
}) => {
  const state = await (
    await page.request.get("http://127.0.0.1:3173/api/workspace")
  ).json();
  const external = await page.request.put("http://127.0.0.1:3173/api/layout", {
    headers: { Origin: "http://127.0.0.1:3173" },
    data: { revision: state.revision, layout: state.layout },
  });
  expect(external.status()).toBe(200);
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(page.locator("[data-layout-status]")).toContainText(
    "Layout not saved",
  );
  const first = page.locator('[data-pane-id="terminal"]');
  await first.locator("textarea").focus();
  await expect(first).toHaveAttribute("data-active", "true");
  await page.keyboard.type("printf 'FOCUS_%s\\n' correct");
  await page.keyboard.press("Enter");
  await expect(first.locator(".xterm-rows")).toContainText("FOCUS_correct");
  const persisted = await (
    await page.request.get("http://127.0.0.1:3173/api/workspace")
  ).json();
  expect(persisted.layout).toEqual(state.layout);
});

test("shell exit closes its pane and persists the empty layout after the last exit", async ({
  page,
}) => {
  await command(page, "export SURVIVOR=alive");
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await command(page, "exit");
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
  await command(page, "echo SURVIVOR_$SURVIVOR");
  await expect(page.locator(".xterm-rows")).toContainText("SURVIVOR_alive");
  await command(page, "exit");
  await expect(page.locator("[data-pane-id]")).toHaveCount(0);
  await expect(page.locator("[data-layout-status]")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.reload();
  await expect(page.locator("[data-pane-id]")).toHaveCount(0);
});

test("queued layout mutations use each preceding save's revision", async ({
  page,
}) => {
  const revisions: number[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/layout", async (route) => {
    revisions.push(route.request().postDataJSON().revision);
    if (revisions.length === 1) await held;
    await route.continue();
  });
  try {
    await splitTerminal(page, "%");
    await expect.poll(() => revisions.length).toBe(1);
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
    await prefix(page, "z");
    await expect(page.locator("[data-pane-id]:visible")).toHaveCount(1);
    const refreshed = page.waitForResponse("**/api/workspace");
    await prefix(page, "d");
    await refreshed;
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
    await expect(page.locator("[data-pane-id]:visible")).toHaveCount(1);
    await page.keyboard.press("Escape");
    expect(revisions).toHaveLength(1);
  } finally {
    release();
  }
  await saved(page);
  expect(revisions).toHaveLength(2);
  expect(revisions[1]).toBe(revisions[0]! + 1);
  await page.reload();
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(page.locator("[data-pane-id]:visible")).toHaveCount(1);
});

test("signing in after session expiry loads a fresh workspace", async ({
  page,
  context,
}) => {
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await saved(page);
  await context.clearCookies();
  await prefix(page, "d");
  await expect(page.getByLabel("Access key")).toBeVisible();
  await page
    .getByLabel("Access key")
    .fill(readFileSync(join(dir, "access-key"), "utf8").trim());
  await page.getByRole("button", { name: "Open terminal" }).click();
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(page.locator("[data-pane-id] [role=status]")).toHaveText([
    "Connected",
    "Connected",
  ]);
  await prefix(page, "z");
  await saved(page);
  await expect(page.locator("[data-pane-id]:visible")).toHaveCount(1);
});

test("terminal mutations update the query cache even when invalidation refetches fail", async ({
  page,
}) => {
  let failNextRefresh = true;
  let refreshes = 0;
  await page.route("**/api/workspace", async (route) => {
    refreshes++;
    if (failNextRefresh) {
      failNextRefresh = false;
      await route.fulfill({
        status: 503,
        body: "Workspace refresh unavailable",
      });
    } else {
      await route.continue();
    }
  });
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await saved(page);
  expect(refreshes).toBe(1);
  await prefix(page, "x");
  await saved(page);
  await prefix(page, "d");
  const terminate = page.getByRole("button", { name: /^Terminate Terminal/ });
  await expect(terminate).toBeVisible();
  await expect.poll(() => refreshes).toBe(2);
  failNextRefresh = true;
  await terminate.click();
  await expect(terminate).toHaveCount(0);
  await expect.poll(() => refreshes).toBe(3);
  await expect(
    page.getByText("No detached terminals.", { exact: false }),
  ).toBeVisible();
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
});

async function createSession(page: Page, directory: string) {
  await prefix(page, "n");
  const input = page.getByLabel("Working directory");
  await expect(input).toBeVisible();
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  await input.fill(directory);
  await input.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
}
async function switchSession(page: Page, name: string) {
  await prefix(page, "s");
  await page
    .getByRole("button", { name: `Switch to ${name}`, exact: false })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("session picker follows Codex attention to a detached terminal", async ({
  page,
}) => {
  test.skip(
    process.platform !== "linux",
    "Agent detection reads Linux process metadata",
  );
  const codex = join(dir, "codex");
  // Use a foreground process with Codex's name and title protocol without a provider login.
  copyFileSync("/bin/bash", codex);
  const terminal = page.locator("[data-active='true']");
  const terminalId = (await terminal.getAttribute("data-terminal-id"))!;
  await command(
    page,
    `'${codex}' -c 'printf "\\033]2;\\342\\240\\213 Default\\007"; read -r'`,
  );
  await prefix(page, "s");
  const row = page.getByRole("button", { name: /^Switch to Default/ });
  const spinner = row.getByTitle("Codex working");
  await expect(spinner).toBeVisible();
  await expect(row).toHaveAccessibleDescription("Codex working");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(spinner).toHaveCSS("animation-duration", "1s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(spinner).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");

  await prefix(page, "x");
  await expect(page.locator("[data-pane-id]")).toHaveCount(0);
  await saved(page);
  mkdirSync(join(dir, "other"));
  await createSession(page, "other");
  await page.reload();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );

  execFileSync("tmux", [
    "-L",
    tmuxSocket,
    "select-pane",
    "-t",
    terminalId,
    "-T",
    "[ . ] Action Required | Default",
  ]);
  await prefix(page, "s");
  await expect(row.getByTitle("Codex needs input")).toBeVisible();
  await expect(row).toHaveAccessibleDescription("Codex needs input");
  await page.keyboard.press("k");
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(terminal).toHaveAttribute("data-terminal-id", terminalId);
  await expect(terminal.getByRole("status")).toHaveText("Connected");
  await expect(terminal.locator("textarea")).toBeFocused();

  // Let the job exit, leaving its stale title behind in the shell.
  await page.keyboard.press("Enter");
  const cleared = page.waitForResponse(
    async (response) =>
      response.url().endsWith("/api/agents") &&
      response.ok() &&
      (await response.json()).length === 0,
  );
  await prefix(page, "s");
  await cleared;
  await expect(row.getByTitle("Codex needs input")).toHaveCount(0);
  await expect(row.getByTitle("Codex working")).toHaveCount(0);
});

test("session picker supports keyboard navigation, search, and creation", async ({
  page,
}) => {
  await prefix(page, "s");
  const picker = page.getByRole("dialog");
  const original = picker.getByRole("button", { name: /^Switch to Default/ });
  await expect(original).toBeFocused();
  await page.keyboard.press("n");
  await expect(picker.getByRole("listbox")).toBeFocused();
  mkdirSync(join(dir, "jnkrd"));
  await page.keyboard.press("/");
  await page.keyboard.type("../missing");
  await page.keyboard.press("Enter");
  await expect(picker.getByRole("alert")).toContainText("existing directory");
  await expect(picker.getByLabel("Working directory")).toBeFocused();
  await picker.getByLabel("Working directory").fill("");
  await page.keyboard.type("jnkrd");
  await expect(picker.getByRole("option")).toContainText("jnkrd");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);

  await prefix(page, "s");
  const created = picker.getByRole("button", { name: /^Switch to jnkrd/ });
  await expect(created).toBeFocused();
  await page.keyboard.press("k");
  await expect(original).toBeFocused();
  await page.keyboard.press("j");
  await expect(created).toBeFocused();
  await page.keyboard.press("/");
  const filter = picker.getByRole("textbox", { name: "Filter sessions" });
  await expect(filter).toBeFocused();
  await page.keyboard.type("jnkrd");
  await expect(filter).toHaveValue("jnkrd");
  await expect(original).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(created).toBeFocused();
  await page.keyboard.press("/");
  await expect(filter).toBeFocused();
  await page.keyboard.press("Control+[");
  await expect(created).toBeFocused();
  await page.keyboard.press("Control+[");
  await expect(picker).toHaveCount(0);
  await prefix(page, "s");
  await page.keyboard.press("/");
  await filter.fill("Default");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await prefix(page, "s");
  await expect(original).toBeFocused();
});

test("directory sessions preserve independent shells, layouts, and selection", async ({
  page,
}) => {
  mkdirSync(join(dir, "project"));
  await command(page, "export SESSION_MARKER=original");
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await saved(page);
  await createSession(page, "project");
  await command(page, "printf 'DIRECTORY_%s\\n' \"$PWD\"");
  await expect(page.locator(".xterm-rows")).toContainText(
    `DIRECTORY_${join(dir, "project")}`,
  );
  await command(page, "export SESSION_MARKER=project");
  await splitTerminal(page, "%");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await expect(
    page.locator("[data-active='true']").getByRole("status"),
  ).toHaveText("Connected");
  await command(page, "pwd");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    join(dir, "project"),
  );
  await prefix(page, "x");
  await saved(page);
  await switchSession(page, "Default");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  await prefix(page, "d");
  await expect(page.getByRole("dialog")).toContainText("No detached terminals");
  await page.keyboard.press("Escape");
  await prefix(page, "h");
  await command(page, "echo MARKER_$SESSION_MARKER");
  await expect(page.locator("[data-active='true'] .xterm-rows")).toContainText(
    "MARKER_original",
  );
  await switchSession(page, "Project");
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  await command(page, "echo MARKER_$SESSION_MARKER");
  await expect(page.locator(".xterm-rows")).toContainText("MARKER_project");
  await prefix(page, "d");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /Reopen Terminal/ }),
  ).toHaveCount(1);
});

test("session picker omits rename and confirms deletion", async ({ page }) => {
  await command(page, "touch session-file");
  await prefix(page, "s");
  await page.getByRole("button", { name: /Switch to Default/ }).press("r");
  await expect(page.getByRole("button", { name: /Rename/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Switch to Default/ }).press("d");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Delete Default", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete session and terminate terminals" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("[data-pane-id]")).toHaveCount(0);
  const state = await (
    await page.request.get("http://127.0.0.1:3173/api/workspace")
  ).json();
  expect(state.sessions).toEqual([]);
  expect(state.terminals).toEqual([]);
  expect(state.selectedSessionId).toBeNull();
  expect(existsSync(join(dir, "session-file"))).toBe(true);
  expect(() =>
    execFileSync("tmux", ["-L", tmuxSocket, "has-session", "-t", "=terminal"], {
      stdio: "ignore",
    }),
  ).toThrow();
  await createSession(page, ".");
});

test("switching sessions waits for queued layout saves", async ({ page }) => {
  mkdirSync(join(dir, "Other"));
  await createSession(page, "Other");
  await switchSession(page, "Default");
  await expect(page.locator("[data-pane-id]").getByRole("status")).toHaveText(
    "Connected",
  );
  let release!: () => void;
  let saving = false;
  let switching = false;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/layout", async (route) => {
    saving = true;
    await held;
    await route.continue();
  });
  page.on("request", (request) => {
    if (request.url().endsWith("/select")) switching = true;
  });
  try {
    await splitTerminal(page, "%");
    await expect.poll(() => saving).toBe(true);
    await prefix(page, "s");
    await page.getByRole("button", { name: /Switch to Other/ }).click();
    await expect(
      page.getByRole("button", { name: /Switch to Other/ }),
    ).toBeDisabled();
    expect(switching).toBe(false);
    release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await switchSession(page, "Default");
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  } finally {
    release();
  }
});

test("resource keyboard selection and shortcuts", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await command(
    page,
    `node -e 'for (const port of [3175,3176]) require("http").createServer().listen(port,"127.0.0.1")'`,
  );
  await expect(
    page.getByRole("region", { name: "Session resources" }).getByRole("button"),
  ).toHaveCount(3, { timeout: 9000 });
  await prefix(page, "i");
  const inspector = page.getByRole("dialog", { name: "Resource Inspector" });
  const rows = inspector.locator("section");
  const first = rows.first();
  const second = rows.last();
  await expect(first).toBeFocused();
  await page.keyboard.press("k");
  await expect(first).toBeFocused();
  await page.keyboard.press("j");
  await expect(second).toBeFocused();
  await expect(second.locator("kbd").first()).toBeVisible();
  await expect(first.locator("kbd").first()).toBeHidden();
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("y");
  await expect(inspector.getByRole("status")).toHaveText("Copied to clipboard");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "127.0.0.1" + (await second.getAttribute("aria-label")),
  );
  await page.keyboard.press("ArrowUp");
  await expect(first).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("Escape");
  await prefix(page, "i");
  await expect(first).toBeFocused();
});

test("inspect and forward a detached terminal service", async ({ page }) => {
  writeFileSync(
    join(dir, "service.mjs"),
    `
 import {createServer} from "node:http";
 import {WebSocketServer} from "${import.meta.resolve("ws")}";
 const server=createServer((req,res)=>{
   res.setHeader("Set-Cookie","upstream=value");
   res.end(req.headers.cookie || "No cookies");
 });
 const ws=new WebSocketServer({server});
 ws.on("connection",client=>client.send("ready"));
 server.listen(3175,"127.0.0.1");
 `,
  );
  await command(page, "node service.mjs");
  const bar = page.getByRole("region", { name: "Session resources" });
  await expect(bar).toContainText(":3175", { timeout: 9000 });
  await prefix(page, "x");
  await bar.getByText(/3175/).click();
  const inspector = page.getByRole("dialog", { name: "Resource Inspector" });
  await expect(inspector).toContainText("127.0.0.1:3175");
  const popup = page.waitForEvent("popup");
  await page.keyboard.press("o");
  const tab = await popup;
  await expect(tab.locator("body")).toContainText("No cookies");
  const url = tab.url();
  expect(await tab.evaluate(() => document.cookie)).toBe("");
  await tab.evaluate(() => {
    document.cookie = "client=test";
  });
  await tab.reload();
  await expect(tab.locator("body")).toContainText("No cookies");
  expect(
    await tab.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const socket = new WebSocket("ws://" + location.host + "/hot");
          socket.onmessage = (e) => {
            resolve(e.data);
            socket.close();
          };
          socket.onerror = () => reject(new Error("WebSocket failed"));
        }),
    ),
  ).toBe("ready");
  await page.keyboard.press("t");
  await expect(inspector).toBeHidden();
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(bar.getByRole("link")).toHaveAttribute("href", url.slice(0, -1));
  await prefix(page, "i");
  await expect(inspector.getByText("Stop forwarding")).toBeVisible();
  await page.keyboard.press("d");
  await expect(inspector.getByText("Open as HTTP")).toBeVisible();
  expect((await tab.reload())?.status()).toBe(403);
  const reopened = page.waitForEvent("popup");
  await inspector.getByText("Open as HTTP").click();
  const next = await reopened;
  await expect(next.locator("body")).toContainText("No cookies");
  expect(next.url()).not.toBe(url);
  await inspector.getByText("Close").click();
  await page.locator("[data-active='true'] .xterm-helper-textarea").focus();
  await page.keyboard.press("Control+c");
  await command(page, "node service.mjs");
  await expect(bar.getByRole("link")).toHaveCount(0, { timeout: 9000 });
  await expect(bar).toContainText(":3175", { timeout: 9000 });
  expect((await next.reload())?.status()).toBe(403);
  await next.close();
  await tab.close();
});

test("directory navigation, live branches and duplicate switching", async ({
  page,
}) => {
  mkdirSync(join(dir, "alpha"));
  mkdirSync(join(dir, "beta"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: join(dir, "beta") });
  git("init", "-b", "main");
  await prefix(page, "n");
  const selected = page.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toContainText("alpha");
  await page.keyboard.press("j");
  await expect(selected).toContainText("beta");
  await page.keyboard.press("k");
  await expect(selected).toContainText("alpha");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Working directory")).toHaveValue("beta/");
  await expect(selected).toContainText("main");
  await page.keyboard.press("Control+[");
  await expect(page.getByRole("listbox")).toBeFocused();
  await page.keyboard.press("Enter");
  const bar = page.locator("[data-layout-status]");
  await expect(bar).toContainText("main");
  git("switch", "-c", "topic");
  await expect(bar).toContainText("topic", { timeout: 8000 });
  await switchSession(page, "Default");
  await createSession(page, "beta/.");
  await expect(bar).toContainText("topic");
  await prefix(page, "s");
  await expect(page.locator("[data-session-id]")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: /^Switch to beta/ }),
  ).toBeFocused();
  await page.keyboard.press("d");
  await page
    .getByRole("button", { name: "Delete session and terminate terminals" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await prefix(page, "n");
  await expect(selected).toContainText("beta");
  await expect(page.getByText("Recent", { exact: true })).toBeVisible();
});

test("splitting previews a view without allocating a terminal or saving until chosen", async ({
  page,
}) => {
  await prefix(page, "z");
  await saved(page);
  const workspace = async () =>
    (await page.request.get("http://127.0.0.1:3173/api/workspace")).json();
  const before = await workspace();
  await prefix(page, "%");
  const picker = page.getByRole("dialog", { name: "Open view" });
  await expect(picker.getByRole("button", { name: /Terminal/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(page.locator("[data-active=true] textarea")).toBeFocused();
  await expect(page.locator("[data-layout-status]")).toContainText("Zoomed");
  expect(await workspace()).toEqual(before);
  await prefix(page, '"');
  const activePane = page.locator("[data-pane-id][data-active=true]");
  await expect(activePane.getByRole("dialog")).toBeVisible();
  const paneId = await activePane.getAttribute("data-pane-id");
  await expect(picker.getByRole("button")).toHaveCount(2);
  await picker.getByRole("button", { name: /Terminal/ }).click();
  await expect(picker).toHaveCount(0);
  await expect(activePane).toHaveAttribute("data-pane-id", paneId!);
  await saved(page);
  const after = await workspace();
  expect(after.layout.root.second.id).toBe(paneId);
  expect(after.layout.root.second.view.kind).toBe("terminal");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  const active = page.locator("[data-active=true]");
  await expect(active.locator("textarea")).toBeFocused();
  expect(await active.getAttribute("data-pane-id")).not.toBe(
    await active.getAttribute("data-terminal-id"),
  );
});
