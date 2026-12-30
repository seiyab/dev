# Development workbench

A local, keyboard-first development workbench with tiled browser terminals
backed by node-pty and independent tmux sessions inside a development container.
See [DESIGN.md](DESIGN.md) for the agreed architecture and later milestones.

## Run with Docker Desktop

```sh
docker compose up --build -d
docker compose exec workbench cat /home/node/.workbench/access-key
```

Open **http://localhost:3000**, then enter the access key. The `frontend` service
publishes this loopback address, serves the UI, and forwards API and WebSocket
traffic to the bridge in `workbench`. Use the exact hostname because requests
are checked against the configured Host and Origin. The key is generated on
first startup and kept in a named volume; it is never printed in application
logs. Anyone with the key can obtain a terminal in this workspace. Do not share
it or place it in a URL.

Reloading or closing the browser preserves the layout and running shells through
tmux. Disconnect detaches without ending a shell. A second browser connection to
the same terminal is refused while it is controlled; disconnect the first before
reconnecting in the second. Typing `exit` ends the shell; use **Recreate** to start
a new one. Container restart also ends running processes; saved panes remain and
offer explicit recreation. Browser authentication expires after twelve hours and
is reset when the bridge restarts.

## Panes and keyboard controls

Each work session has a working directory, pane layout, and its own terminal
resources. Click a pane to focus it; its green border indicates where ordinary
keyboard input goes. Splits open a view picker in the proposed pane. Press `t`
or Enter to start a terminal in the session's directory, or Escape to cancel. Each
terminal has its own shell and tmux session. Splitting, resizing, and zooming preserve existing terminal views
and processes.

Press **Ctrl-g**, release it, then press a command key:

| Key                   | Action                                                 |
| --------------------- | ------------------------------------------------------ |
| `%`                   | Split left/right                                       |
| `"`                   | Split top/bottom                                       |
| `h` / `j` / `k` / `l` | Focus left/down/up/right without wrapping              |
| `H` / `J` / `K` / `L` | Move a split boundary, entering resize mode            |
| `[`                   | Open the active pane’s tmux history                    |
| `z`                   | Zoom the active pane or restore the layout             |
| `x`                   | Close the pane and keep its terminal                   |
| `d`                   | Open the detached-terminal picker                      |
| `i`                   | Inspect session resources                              |
| `n`                   | Create a session or open an existing directory session |
| `s`                   | Switch or manage work sessions                         |
| `p` / `?`             | Open the command palette and binding help              |
| `Ctrl-g`              | Send a literal Ctrl-g to the focused application       |
| `Escape`              | Cancel the pending command or leave resize mode        |

In resize mode, repeat `h/j/k/l` until Escape. Resize acts on the closest enclosing
split of the requested orientation, moving its boundary in five-percent steps.
The prefix prompt shows available bindings; invalid commands are swallowed with
visible feedback. IME composition and browser/OS shortcuts are left alone in
normal typing mode. Losing browser focus clears the pending prefix/resize mode.
The accent border marks the focused pane. Click the session label in the bottom
status bar to switch sessions, or click **Ctrl-g ? Help** to open the command
palette. Press **Escape** or **Ctrl-[** to close the command palette, detached
terminal picker, or Resource Inspector and return focus to the terminal.

In tmux copy mode, use **Page Up**, **Page Down**, or **j/k** to navigate.
Use **Space** to start a selection, **Enter** to copy it to a tmux buffer,
or **q** to exit. To copy to your local clipboard, select the visible text
with the mouse and use the browser’s copy shortcut. Retained pane history
remains available after a browser refresh as long as the tmux pane survives.

Manually closing a pane keeps its terminal running. Reopen it from **Detached
terminals**, even after closing the last pane or reloading the browser. Exiting
its shell automatically closes the pane; the work session remains, even when its
last shell exits. Start a new terminal to get another shell. The picker also offers
**Terminate**, which ends a detached terminal and removes its resource. Use
**Disconnect** in the command palette to release control without removing a
pane. Select **Reconnect** in the pane or palette to resume. Hidden panes stay
connected while another is zoomed.

Layout, focus, zoom, split ratios, and terminal identities are stored in versioned
`workspace.json` in the state volume. Wait for **Layout saved** before closing the
browser immediately after changing the layout. Writes use atomic replacement and
revision checks: concurrent layout edits are rejected with a reload message.
There is a limit of 16 panes per session, 64 sessions, and 64 terminal resources
across all sessions; terminate unused detached terminals to free resources. The original prototype's terminal is reused
when workspace metadata is first created.

## Work sessions

Use **Ctrl-g n** to open the directory picker. You can also choose **Create session**
in the command palette or press **n** in the session picker (**Ctrl-g s**).
The directory picker shows recent directories and workspace entries. Use **j/k**
or the arrow keys to move, **/** to type a path, and **Tab** to complete the
highlighted directory. **Enter** creates a session or switches to the session
already using that directory, including when accessed through a symlink.
The workbench remembers up to ten recent paths across session deletion.

In the session picker, use **j/k** to move and **Enter** to switch. Press **/**
to search names, full paths, branches and pull requests. **Escape** or **Ctrl-[**
returns from typing to navigation and closes the picker from navigation.
Session labels show the directory basename and current Git branch (or short
commit ID for detached HEAD). Existing names appear before the directory.
Git information follows the configured directory, independent of shell navigation.

Relative directories resolve from the configured workspace root (`/home/node/workspace`
in Compose); absolute directories must also be inside that root. The workbench
does not create directories or Git worktrees. New terminals start in this directory;
existing shells retain their current directories.

Switching saves pending layout edits before detaching the previous session's
views. Shells keep running, and switching back restores its layout and focus.
The selected session is restored on reload. Detached-terminal pickers only show
terminals belonging to the current session.

In a Workbench terminal, a successful `box gh pr create` links the returned PR
to that terminal’s session, including when the PR already exists. The link
appears on the next refresh. Unlinking prevents automatic relinking in that
session. After upgrading, open a new terminal to enable this
behavior. Both the workbench and Git broker need the update.

Press **Ctrl-g i** to inspect linked pull requests.
The [GitHub broker](apps/git-broker/GITHUB.md) must have access to the repository.
The resource bar prioritizes changes requested and failing checks. The session
picker shows all linked PRs and supports searching by repository, number or title.
Open a PR in a new tab or **Unlink** it in the inspector. Unlinking only removes
the reference from this session. Each session can save up to 32 PRs.

In the session picker, press `d` to open
the delete confirmation. Deleting a session terminates all its terminals
(including detached ones) and removes its metadata. Project files stay intact.
Deleting the selected session switches to another session or shows the empty
session chooser if none remain.

Existing workspace metadata is automatically migrated to version 2 as a **Default**
session, preserving terminal IDs and layout. All sessions share the container and
filesystem; they provide organization rather than isolation. Session and layout
edits share revision checks, so conflicting edits from another browser require reload.

```sh
docker compose down
```

This preserves the project, workbench state, Codex, Git, and Neovim data volumes. Do not add `--volumes`
unless you intend to delete that data.

When upgrading from the separate Workbench Compose files, keep the same Compose
project name (by default, the directory name) to reuse all Workbench and GitHub
volumes. If the old `mise` and `git` services are running, stop them with
`docker compose down` before updating. Their volumes are separate.

Workbench does not mount your host projects, SSH agent, agent
credentials, or Docker socket. It runs as a non-root user with dropped Linux
capabilities and no privilege escalation. It includes Zsh, Bash, Git, tmux, Neovim,
lazygit, and Codex CLI, plus the Neovim configuration described below. Outbound
network access is available; this is not an egress sandbox.

### Running services

The bottom status bar shows TCP listeners discovered under the current session’s
tmux shells on Linux, including detached terminals. Press **Ctrl-g i** to
focus a service’s terminal or copy its container address. Untraceable processes
such as detached daemons may be missing.

For a web server, choose **Open as HTTP**. Workbench opens a unique
`http://<random>.localhost:41001` address. Compose publishes this gateway
only on host loopback. Treat the URL as private. The forward supports WebSocket
upgrades and strips cookies in both directions. Use it for cookie-free apps
that accept subdomains of localhost. Only select HTTP for a known web server.
Other TCP services such as PostgreSQL are discoverable for use inside the box.

The URL survives reloads, idle time and session switches while the same
listener runs. **Stop forwarding** leaves the server running. Stopping the
server, deleting its session or restarting the bridge invalidates the URL.
Outside Compose, set `WORKBENCH_FORWARD_PORT=0` to disable the gateway.

### Codex status in the session picker

**Ctrl-g s** shows a spinner while Codex is working and a circled exclamation
mark when it needs input. Hover over the icon for its status. Selecting a waiting
session focuses its oldest observed waiting terminal and reopens it if the layout
has room. Status refreshes every two seconds and follows the foreground Codex
process, including while you work in another session. Idle Codex sessions and
ordinary shells have no icon. Keep Codex's default terminal title and animation settings for
working status.

## Container tools

New workbench terminals open in Zsh with vi editing enabled. Press **Escape**
for command mode and **i** to return to insert mode. The prompt shows the
current directory and the Git branch, or the short commit ID when HEAD is
detached. Shell history is shared across panes and persists in the workbench
state volume across container restarts and rebuilds.

The workbench image includes pinned releases of
[Neovim 0.12.6](https://github.com/neovim/neovim/releases/tag/v0.12.6),
and [lazygit 0.66.3](https://github.com/jesseduffield/lazygit/releases/tag/v0.66.3).
The image installs the latest stable Codex CLI when the install step runs,
using the [standalone installer](https://chatgpt.com/codex/install.sh). The Neovim
and lazygit archives are SHA-256 checked for both arm64 and amd64. Git's default
editor inside the container is `nvim`. The Git volume preserves
`~/.config/git` across container recreation. Git writes `git config --global`
settings to `~/.config/git/config` when `~/.gitconfig` is absent.

`/home/node/.config/nvim` is a checkout of [seiyab/nv](https://github.com/seiyab/nv),
pinned to `7a7e3830290bf2b7805de2d0a9cbfa76bee18327`. Its plugin manager installs
plugins on first launch; allow network access while that completes. Language
servers and other external tools are managed by the configuration's Mason setup.
The Neovim data volume preserves lazy.nvim, its installed plugins, and Mason
downloads across container recreation. The image supplies the Neovim configuration.
To use a different config commit, rebuild with `docker compose build
--build-arg NVIM_CONFIG_REVISION=<commit>`, then start the updated image.

After rebuilding the image, run `nvim`, `lazygit`, or `codex` from a workbench
terminal. For Codex authentication, run `codex login --device-auth` inside the
container. The Codex volume preserves container-local login credentials, session
history, and settings across container recreation. Use `codex resume` to reopen a
saved session. The image provides box-wide Codex guidance through
`~/.codex/AGENTS.md`. Update [workbench/AGENTS.md](workbench/AGENTS.md) and rebuild
the image to change that guidance.

To upgrade Codex, run `codex update` in a workbench browser terminal, then run
`codex --version` to check the installed version. New Codex launches use the
updated release. The CLI volume keeps that release across container recreation.

The image also supplies a Codex permission profile under `/etc/codex`. It allows
workspace edits and network access without command approval prompts. Sandboxed
commands are denied reads of Codex's login file, session transcripts and history,
the workbench access key, and the terminal control socket. The profile makes
`.git` writable at workspace roots so Codex can stage and commit changes.
This also permits edits to local Git configuration and hooks. The inherited
protections for `.agents`, `.codex`, and `.aws` remain in place. Publishing
through the Git broker still requires a repository grant.

After rebuilding and recreating the workbench, sign in to Codex and run this
check from a fresh workbench terminal. It verifies that the sandbox can commit
in a temporary checkout while the login file remains unreadable and the other
protected directories reject writes.

```sh
(
  set -e
  credential=/home/node/.codex/auth.json
  test -r "$credential"
  repo=$(mktemp -d /home/node/workspace/sandbox-probe.XXXXXX)
  trap 'find "$repo" -depth -delete' EXIT
  cd "$repo"
  git init -q
  mkdir .agents .codex .aws
  codex sandbox linux -- sh -ec '
    test ! -r "$1"
    for dir in .agents .codex .aws; do
      if touch "$dir/probe" 2>/dev/null; then
        echo "Unexpected write access to $dir" >&2
        exit 1
      fi
    done
    echo probe > probe.txt
    git add probe.txt
    git -c user.name=Probe -c user.email=probe@example.invalid commit -qm probe
    test "$(git show HEAD:probe.txt)" = probe
  ' sh "$credential"
)
```

The image installs system Bubblewrap. If Codex fails with `bwrap: No permissions
to create a new namespace`, rebuild and recreate the workbench with the
namespace compatibility override:

```sh
WORKBENCH_SECCOMP=unconfined docker compose up --build -d
```

The default is `WORKBENCH_SECCOMP=builtin`. The override disables Docker's outer seccomp filter for the workbench service.
AppArmor stays active where enabled, and Codex retains its inner sandbox. The
workbench runs as a non-root user with capabilities dropped and
`no-new-privileges`. If namespace creation still fails, check whether the Docker
host permits unprivileged user namespaces and inspect its AppArmor audit logs
before changing the AppArmor profile.

## Git publishing

The Git broker starts automatically. You can use Workbench without provisioning it.
Use [GitHub publishing setup](apps/git-broker/GITHUB.md) to enable scoped pushes
to selected public repositories through a separate broker using a GitHub App or fine-grained token. Provisioning
and startup run through Docker Compose; the credential enters through stdin and
provisioning outputs stay in separate Docker-managed named volumes. No writable
host bind mounts or host Node, pnpm, Git, or build toolchains are required. The default workbench still starts without GitHub credentials.
Use `box gh pr create --title "Describe the change" --body-file ./pr-description.md`
after pushing an owned branch. See the setup guide for GitHub permissions and base-branch policy.

An optional [local prototype for contributors](apps/git-broker/README.md) exercises
Git and lazygit against a test upstream without GitHub credentials. Its pnpm
commands are for repository development, not normal workbench setup.

## Local development

Install the Node version in `.node-version`, pnpm 10.34.9, tmux, a shell, and the
node-pty build prerequisites (Python 3, make, and a C++ compiler on Linux).

```sh
pnpm install --frozen-lockfile
WORKBENCH_ORIGIN=http://localhost:5173 pnpm dev
```

Open http://localhost:5173. Read `apps/bridge/.workbench/access-key` to sign in.
The Vite server proxies API and WebSocket requests to the bridge on port 3000.
The local shell runs as your current user: use Compose for container isolation.
Local terminal working files live in `apps/bridge/workspace`, which is ignored.

To run the production build locally:

```sh
pnpm build
pnpm start
```

Open http://localhost:3000, using the same access key file. `WORKBENCH_HOST`,
`WORKBENCH_PORT`, `WORKBENCH_ORIGIN`, `WORKBENCH_STATE_DIR`,
`WORKBENCH_WORKSPACE_DIR`, `WORKBENCH_WEB_ROOT`, `WORKBENCH_SHELL`, and
`WORKBENCH_TMUX_SOCKET` configure the bridge. Relative paths resolve from the
bridge process's working directory. Set `WORKBENCH_WEB_ROOT` to an empty value
to disable static asset serving. The origin must be a single exact origin,
without a trailing slash. Do not expose the bridge on a network interface
without an appropriately secured deployment.

## Checks

```sh
pnpm check
pnpm exec playwright install chromium
pnpm test:browser
```

The local Oxlint rule `ecq/filter-keys` requires `ecq.keyOf(factory)` instead of
`factory().queryKey` in non-exact query filters, including invalidation, removal,
refetch, and cancellation. It recognizes local `ecq.query`/`ecq.client` factories
and imports from the `queryModules` configured in `oxlint.config.ts`. Exact cache
reads/writes, filters with `exact: true`, and factory calls with arguments stay
unchanged. `pnpm exec oxlint --fix apps packages` fixes violations when an
unshadowed ECQ import is available. Rule integration tests run with `pnpm test`.

`workbench/prefer-mutation-context-client` warns when an explicitly typed
`QueryClient` parameter is used only inside callbacks of directly returned
`mutationOptions(...)`. Prefer the callbacks' `context.client` in that case.
The rule leaves parameters used elsewhere alone and provides no autofix: changing
factory signatures and callers, or intentionally targeting another query client,
requires review.

Backend integration tests create temporary tmux servers and exercise real PTYs,
authentication, upgrade rejection, independent terminals, layout validation and
revision conflicts, bridge restart, explicit recreation, resize, reconnect, and
high-output flow control. Browser tests use the production frontend and verify
keyboard splits, focus, resizing, zoom, prefix passthrough, reload persistence,
detached terminals, directory sessions, deletion, and an unsaved nvim buffer. Browser tests require nvim.

Multiple tabs, worktree integration, mouse-drag resizing, configurable bindings,
controller takeover, PWA installation, and scoped GitHub publishing are later
increments.
The existing container and Git scripts remain unchanged.
