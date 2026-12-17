# Session Resources

Proposed feature for [Development workbench](DESIGN.md). The first release should let one developer decide which parallel task to revisit without opening each terminal or GitHub tab.

## Product contract

**Linked resources** are saved references to issues and pull requests. **Live resources** are detected services and agents. The Resource Inspector offers **Link resource** and **Unlink resource** for saved references.

A work session represents ongoing work. It can span repositories, outlive a shell, and track several issues. A PR belongs in the view even after its branch changes. A service belongs there only while its process can be traced to the session.

From anywhere, press **Ctrl-g s** to answer three questions.

1. Which session needs me now, and why?
2. What is still waiting on checks or review, and which issues remain open?
3. Can I go directly to the relevant PR, issue, agent prompt or running service?

### Resource Bar (P0)

Show one compact row between the existing toolbar and terminal canvas whenever the selected session has links or detected services. Keep it visible during zoom and while the picker is closed. Hide it when empty. Leave the bottom status line available for keyboard hints and save feedback.

```text
#61 Fix checkout · Open    PR #84 · CI passed · Review required    :5173 ↗    +2
```

- Open issue and PR links in a new tab. Show repository names when needed to distinguish items. Use the same status text, priority and freshness rules as the picker.
- Keep the highest priority PR visible first when space is tight. Truncate titles, then collapse extra items into a +N button that opens the Resource Inspector. Ctrl-g i provides the same access.
- Switch content by selected session ID immediately. Never show the previous session's links while loading. Background updates must preserve terminal focus and scroll position.
- Add ports with listener discovery. Selecting a port opens its details. Show a direct browser link only for an active HTTP forward.

### Example picker

```text
Sessions    [All]  Attention (2)  Waiting  Unknown     / Search
              GitHub                    Issues      Local
> Checkout    #84 changes requested     #61 open    :5173  :8080
              CI failed · 1 more PR
  Importer    #91 CI running            #72 open    Agent needs input
  Docs        #93 approved · CI passed  #78 open    :4321
  Cleanup     #79 merged                #65 closed  —
  Sandbox     —                         —           Agent working

  j/k move    Enter switch    i inspect    / search    Esc return
```

Keep the existing picker order by default. Add a filter cycle on Tab within the list, preserve the focused session by ID across refreshes, and search names, repository slugs, exact numbers and available titles. Keep archive controls and create shortcuts. On narrow screens stack the columns. Show text alongside color. A row shows the highest priority PR, additional count, open/total issues and local activity. Always expose additional attention reasons, even if they come from another PR.

**Inspect** opens the Resource Inspector without switching or attaching. **Ctrl-g i** inspects the active session directly. Group entries by repository, then list agents and services by terminal. Show full titles, status age, source of association and explicit actions. Enter on a GitHub item opens its canonical URL in a new tab. Focus terminal uses the existing save-before-switch and detached terminal flows. Escape restores previous focus. Include palette and pointer equivalents.

### Rules for attention

| Signal                                                   | Result                                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Agent needs input                                        | Attention, jump to the exact terminal                                                          |
| Open PR with changes requested or failed/error checks    | Attention, open the review or checks tab                                                       |
| Non-draft open PR with review required or pending checks | Waiting, show which dependency                                                                 |
| Approved with successful checks                          | Show both facts. Never infer mergeability                                                      |
| Draft, merged or closed PR                               | Show lifecycle. Draft failures still count. Ignore historical failures on merged or closed PRs |
| Open, closed or reopened issue                           | Show current state. An open issue alone creates no alert                                       |
| Missing permissions, stale data or unknown result        | Unknown for the affected field, show reason and last successful time                           |

Filters can overlap. Count distinct sessions per filter. Rank reasons by agent input, requested changes, failed checks, waiting, then other states. Break ties by repository and number. Evaluate all links. Missing checks and missing review decisions are separate from passed and approved. A new head invalidates the previous checks immediately. Never auto-close issues, archive sessions or take GitHub actions.

### Scope

Ship the Resource Bar, picker, read-only GitHub status and agent linking first. Next add listener discovery and HTTP port forwarding. Reuse existing agent status throughout. Later candidates are a branch/worktree mismatch warning, a short handoff note, and a link to the failing CI run. Defer general bookmarks, transcript indexing, persistent notifications, issue editing, process control and public tunnels.

## Component design

```text
Web picker / Resource Inspector
    | authenticated resource queries and link mutations
Bridge
    |-- workspace store       session identities and durable links
    |-- GitHub refresh queue  -> git-broker -> GitHub App
    |-- agent monitor         existing terminal status
    |-- listener monitor      tmux and Linux process/socket snapshots
    +-- port forwards         -> isolated loopback HTTP gateway
```

Keep the bridge as the join point. The broker knows repository grants and GitHub, never pane layouts. Sessions organize work inside a shared box. They confer no authority.

### Contracts and storage

Add shared types in packages/protocol. Extend workspace.json to v3 with links, suppressed item keys and a link revision per WorkSession. Migrate v1 through the existing v2 loader and initialize empty arrays and zero link revisions. Validate on load, preserve IDs and layouts, and use the existing atomic write. Do not persist titles, checks, agent state, processes or forwarding addresses.

```ts
type Item = { repo: string; kind: "pr" | "issue"; number: number };
type Link = Item & { source: "manual" | "cli" | "confirmed"; linkedAt: number };
type Observation<T> = {
  value?: T;
  observedAt?: number;
  error?: "unavailable" | "denied" | "limited" | "offline";
};
type Pull = {
  title: string;
  state: "open" | "draft" | "merged" | "closed";
  headOid: string;
  review: "approved" | "changes" | "required" | "none" | "unknown";
  checks: "passed" | "failed" | "pending" | "none" | "unknown";
};
type Issue = { title: string; state: "open" | "closed" };
type Listener = {
  id: string;
  sessionId: string;
  terminalId: string;
  processName: string;
  port: number;
  family: "v4" | "v6";
  observedAt: number;
};
type SessionResource =
  | { type: "linked"; sessionId: string; link: Link }
  | { type: "service"; listener: Listener }
  | { type: "agent"; status: AgentStatus };
```

SessionResource is a view model. Only linked resources persist.

Use lowercase owner/repo, kind and positive integer number as the unique key within a session. Limit to 32 links per session initially. Keep issue links local to each session. Defer cross-session issue sharing and synchronization. An explicit add checks only the target session, so an existing link elsewhere neither blocks the add nor moves the original. Unlink affects only the current session. Retain links on rename, archive and restart. Exclude archived sessions from background GitHub refresh unless viewed. Delete links with their session and discard late results.

### Bridge API

Proposed routes under the existing authenticated API. Apply normal origin checks and body validation. Keep terminal WebSockets unchanged.

| Method and path                                           | Behavior                                                                                                                                                                                                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /resources                                            | Return workspace revision, session links and link revisions, observations keyed by item, and listeners and active forwards grouped by session with sampling health. Use existing agents query alongside it |
| POST /sessions/:id/resources                              | Accept one item and the expected link revision. Add the link if absent and return the current workspace. An existing link leaves the revision unchanged.                                                   |
| DELETE /sessions/:id/resources/:owner/:repo/:kind/:number | Remove with expected link revision, return updated workspace                                                                                                                                               |
| POST /resources/refresh                                   | Queue a bounded refresh of linked items, coalescing duplicates                                                                                                                                             |
| POST /sessions/:id/forwards                               | Accept an observed listener ID and mode (http initially). Return the existing or new forward ID and stable local URL                                                                                       |
| DELETE /sessions/:id/forwards/:forwardId                  | Revoke forwarding without stopping the service                                                                                                                                                             |

Serialize link mutations against the latest workspace and reject stale link revisions with 409. Refetch before retrying and preserve unsaved local edits. Keep status refresh entirely outside workspace revisioning. On revision mismatch refresh workspace and join only current IDs.

### GitHub adapter

Extend apps/git-broker/src with one fixed summary operation per granted repository. Resolve the box through its existing capability, verify repository identity and read scope on every request, cap batches at 20 items, and reject arbitrary API paths, GraphQL documents or URLs. Use a separate repository-scoped read token cache. Preserve existing write-token validation. Plan for Pull requests, Issues, Checks and Commit statuses read permissions. Verify field access against a test installation before rollout. Degrade individual fields if permissions are missing.

Use a broker-owned [GitHub GraphQL query](https://docs.github.com/en/graphql/reference/pulls) for PR state, isDraft, reviewDecision, headRefOid, statusCheckRollup and issue state. Normalize FAILURE/ERROR to failed, PENDING/EXPECTED to pending and SUCCESS to passed. Treat partial GraphQL errors as unknown on affected fields. Never combine checks and a head from different observations. Return only normalized summaries, without bodies, logs or credentials.

Poll the bridge every 5 seconds while the Resource Bar, picker or Resource Inspector is visible with one shared web query. Serve cached results immediately. Refresh active GitHub items at most once per minute by default while the UI is in use, with two concurrent batches per box. On reopening, queue overdue items first. Mark values stale after three minutes and exclude stale signals from attention counts. Respect rate resets and retry delays. Back off on network errors, retaining timestamped results. On access denial or grant removal clear private observations and show only the stored reference. Never represent a failed fetch as a clean result.

## Linking policy for people and agents

| Evidence                                                                    | Action                                                                                     |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Successful box gh pr create in a known terminal                             | Automatically link the returned PR, including an existing PR returned by the broker        |
| User pastes a canonical GitHub PR or issue URL in the Resource Inspector    | Link after validating the reference and repository grant                                   |
| Agent explicitly runs box session link with a canonical URL                 | Link to its own session, show agent/CLI provenance and offer undo                          |
| Linked PR has a GitHub closing issue reference                              | Offer once in the Resource Inspector after checking the target grant. Require confirmation |
| Same directory, branch name, commit message, terminal text or issue mention | Do nothing                                                                                 |

No speculative links in the picker. Limit suggestions to three per session. Store dismissed keys per session, clear on explicit add. Unlink suppresses automatic relinking of the same item until a deliberate add. No cascading suggestions. The first release can omit suggestions entirely.

### Container interface

```sh
box session link https://github.com/acme/shop/issues/61
box session links --json
box gh pr create --title "Fix checkout" --base main
```

1. At tmux terminal creation pass a terminal identifier into that terminal's environment. Resolve terminal to session in the bridge, never via the selected browser session or working directory. Reject missing, terminated or inconsistent identities. Do not accept a target session option.
2. Add a narrow local Unix socket handler to the bridge for list and add. Reuse apps/git-broker/src/cli.ts as dispatcher. Limit reads to linked references, cap payload size and rate, validate exact github.com paths and granted repositories, and derive URLs from fields. Keep browser credentials out of shells. Terminal identity is an attribution hint that same-user processes can spoof. This interface cannot provide isolation between agents.
3. After broker success, the PR command passes the validated result to the handler with a short timeout. Preserve stdout, JSON and successful exit status if linking fails. Print a recovery command on stderr. Never retry PR creation for a link failure. An explicit link command returns a nonzero exit code on failure.
4. Apply the same duplicate and session checks to CLI writes, merging into current state synchronously after asynchronous validation. To avoid background writes invalidating layout saves, keep a separate link revision per session and use workspaceStore.update(next, false) for link-only changes. Require the link revision instead of the layout revision on UI link mutations. Include link revisions and links in GET /resources. Layout writes must preserve the latest links server-side. Restrict removal to the UI initially.
5. Document the agent convention in workbench/AGENTS.md at implementation time. Add only items explicitly assigned or directly worked on. List existing links first. PR creation already handles its own link.

## Running services

In apps/bridge/src/api/state, reuse the tmux inventory pattern from agents.ts. Include detached terminals. Sample every three seconds while observed, with a single in-flight scan and bounded file access.

1. Map tmux pane root PIDs to TerminalResource IDs. Snapshot process parent IDs and start times. Join TCP LISTEN inodes from /proc/net/tcp and tcp6 to process file descriptors.
2. Follow parent chains to known roots and map through terminal.sessionId. Group shared workers of one terminal. Omit ambiguous, reparented or inaccessible processes without trustworthy attribution. Never match by port number or project directory. Exclude infrastructure listeners.
3. Use an opaque ephemeral ID bound to socket inode, address, process start time and terminal. Return a short executable name only. Never collect arguments, environment or terminal output for discovery. Remove on the next successful negative scan. Disable opening on scan failure.
4. Show process, terminal, container address and forwarding state. Offer **Focus terminal** and **Copy container address** for every listener. For wildcard binds, copy a usable container loopback address. Label it as container-only. TCP does not identify the application protocol. Do not probe unknown services or infer a protocol from a port number alone.

### Port forwarding

Discover TCP listeners automatically. Forward only on request. Compose publishes the Workbench frontend at localhost:3000, so a container address alone does not give a host browser or database client access.

| Service                                      | Initial behavior                                                                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| HTTP development server                      | **Open as HTTP** starts forwarding and opens the local URL. Subsequent clicks reuse it. Support WebSocket upgrades for hot reload |
| PostgreSQL or another known non-HTTP service | Show the endpoint and terminal actions. Suppress browser actions for known non-HTTP processes                                     |
| Unknown TCP service                          | Default to details. Allow explicit **Open as HTTP** if the user knows it serves HTTP                                              |

For example, a server inside the container on port 5173 might open at http://example.localhost:41001. Keep this mapping across inactivity, browser reloads, terminal detachment, session switches and archive while the same listener runs. Continue monitoring active forwards even with no browser connected. **Stop forwarding** leaves the process running. Remove the mapping and close streams on listener loss, session deletion or bridge/container restart. A replacement process on the same port requires a new forward.

Publish a single loopback gateway on port 41001 in Compose. Use a fresh random localhost subdomain per forward. [Cookies are shared across ports on the same host](https://www.rfc-editor.org/rfc/rfc6265.html#section-8.5). Keep the Workbench origin and host checks intact. Never serve project HTML on the terminal control origin.

The bridge revalidates listener identity and session ownership on allocation and each new connection. Allow only supported loopback or wildcard listeners through an internal relay. Never accept caller-provided destinations. Require exact host validation, reject cross-site subrequests by default and strip Cookie and Set-Cookie for the initial cookie-free HTTP implementation. Local processes can reach forwarded ports. Never silently reuse a browser origin for a different listener. Validate fresh hostnames or safe origin reset and service worker isolation before shipping.

**Deferred host TCP forwarding.** If host clients become a priority, add an explicit **Forward TCP** mode with a byte-transparent relay and **Copy host address**. Return host and port instead of a browser URL. For example, a host client could use `psql -h 127.0.0.1 -p 41002 -U USER -d DATABASE`. A PostgreSQL URI is a client connection string. Never infer credentials or database names. Require explicit opt-in because local clients can connect and the service may trust loopback connections. Keep database authentication in the service.

## Delivery and acceptance

| Milestone                                             | Release test                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Durable links, Resource Bar and Resource Inspector | Migrate v1/v2 fixtures. Link two issues to one session. Repeat an add and verify no duplicate. Rename, archive, restart and reopen. Unlink one issue and verify the other remains. Reject invalid URLs and unknown sessions                                                                                                                                                                                   |
| 2. GitHub triage                                      | With the picker closed, verify that the bar reflects CI updates, switches sessions without stale links, handles overflow and hides when empty. Two sessions share a repository. One PR fails while another passes. Only the affected session enters Attention. Change the head, deny checks access, simulate rate limits and revoke the grant. Verify no false success or retained private title after denial |
| 3. Agent integration                                  | Switch from A to B while A creates a PR. Only A receives it. Repeat, unlink and retry. Verify suppression, concurrent layout save, missing socket, deleted terminal and unchanged PR JSON                                                                                                                                                                                                                     |
| 4. Listeners                                          | Launch two servers from different terminals in the same directory. Detach one, restart the other on the same port, then restart the container. Confirm ownership, ID rotation and disappearance. Simulate unreadable procfs                                                                                                                                                                                   |
| 5. Port forwarding                                    | Verify stable URL after idle, reload and switching, WebSocket hot reload, explicit stop, loopback binding, host rejection and cookie isolation. Confirm old tabs cannot reach a replacement listener. Discover PostgreSQL without probing it, opening a browser or forwarding it                                                                                                                              |

Use protocol and bridge unit tests for migrations, joins and ranking, broker fixture tests for permission and response handling, and Playwright for keyboard navigation, focus restoration and failure states. Target a cached picker render within 250 ms with 64 sessions and no dependency on GitHub latency. Validate with simulated slow upstream responses.

## Design precedents

[GitHub Codespaces](https://docs.github.com/en/codespaces/troubleshooting/troubleshooting-port-forwarding-for-github-codespaces) makes discovered ports actionable. Workbench needs process ownership too because sessions share a container. [GitHub Copilot's PR workflow](https://docs.github.com/en/copilot/tutorials/explore-pull-requests) connects a PR back to the agent session that produced it. Capture that relationship at creation time and make it searchable in the opposite direction from the picker.
