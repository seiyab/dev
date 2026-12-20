# GitHub publishing from the workbench

Compose starts a separate Git publishing broker alongside Workbench. Until
provisioned, the broker waits without opening a listening socket. Its health
check accepts this idle state. Provisioning enables Git/lazygit pushes and `box gh pr create` from workbench terminals.

## Choose a credential

GitHub App authentication is the default. Both modes support public repositories
only and enforce the same box, branch ownership, and PR base restrictions.

### Fine-grained personal access token

Create a fine-grained token for the selected repositories with Contents and Pull
requests read/write access. Git and PR operations share the token's permissions
and run as its owner. The broker cannot narrow these permissions per operation.
Store the token in a file outside the workspace on the Docker host.

```sh
export WORKBENCH_BOX_ID=local
export WORKBENCH_GITHUB_AUTH=token
unset WORKBENCH_GITHUB_APP_ID
export WORKBENCH_GITHUB_REPOSITORIES='[{"id":"OWNER/REPO","repositoryId":123456}]'
docker compose run --build --rm -T broker-provision < /absolute/path/to/github-token.txt
```

Use the numeric ID from `https://api.github.com/repos/OWNER/REPO`. Omit
`installationId`. Supply a single `github_pat_` token on stdin, optionally
ending in a newline. The offline provisioner checks its format only.
[Start the services](#start-the-services) and check access with the ref listing.
To renew, repeat provisioning with the replacement token and restart the broker.
Switching modes removes the previous credential file from the volume.
Revoke unused credentials separately on GitHub.

### GitHub App

Set `WORKBENCH_GITHUB_AUTH=app` or leave it unset.

Use a GitHub App installed on **only selected repositories**. For this stage grant
repository **Contents: Read and write** and **Pull requests: Read and write**.
For CI results also grant **Checks** and **Commit statuses** read access.
If GitHub rejects the requested summary permissions with HTTP 422, the broker
retries with Pull requests read access alone and displays CI as unknown.
Automatic linking uses a separate confirmation of a successful submission
from the same box within the last 30 seconds.
Metadata read access is implicit. Approve the updated permissions on existing
installations as well. The broker requests tokens scoped to one numeric repository
ID at a time: Contents-only for Git transport, and Pull requests-only for PR creation. Session summaries use a separate read-only token for Contents, Pull requests, Checks and Commit statuses. It does not request Workflows permission, so
publishing workflow changes may be rejected by GitHub. No OAuth user login or
webhook receiver is needed for these operations.

Keep the downloaded RSA private key on your Docker Desktop host, outside this
repository. Gather the App/client ID, installation ID, canonical `OWNER/REPO`, and
numeric repository ID. Public repository metadata is available from
`https://api.github.com/repos/OWNER/REPO`. Installation IDs are available from the
App's installation settings or the GitHub App API. See GitHub's
[installation authentication documentation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation).

Only public repositories are supported in this stage. The broker verifies numeric
identity, canonical name, and public visibility before using an installation token
for Git. Public clone/fetch continues directly to GitHub; neither `gh auth login`
nor a GitHub token inside the workbench is required.

### Provision the App into Docker-managed volumes

Only Docker with Compose and a standard host shell are required. No host Node,
pnpm, Git, build tools, UID/GID settings, or writable host bind mounts are needed.
From the repo root, supply the non-secret settings through environment variables:

```sh
export WORKBENCH_BOX_ID=local
export WORKBENCH_GITHUB_APP_ID=REPLACE_WITH_APP_OR_CLIENT_ID
export WORKBENCH_GITHUB_REPOSITORIES='[{"id":"OWNER/REPO","repositoryId":123456,"installationId":789012}]'
```

Then pipe the downloaded App private key into the one-off provisioner:

```sh
docker compose run --build --rm -T broker-provision < "/absolute/path/to/the-app-private-key.pem"
```

The shell reads that existing host file; the container receives its contents on
stdin. The key is not passed in arguments, environment variables, or a host bind
mount, and is never printed. The provisioner accepts only an unencrypted RSA key,
with a 64 KiB input limit. Its runtime has no network, Docker socket, or Linux
capabilities, and its root filesystem is read-only. Building the image still needs
network access to download dependencies.

## Credential storage

Provisioning writes only to two named volumes, as the image's fixed non-root
`node` user:

| Volume                      | Contents              | Provisioner | Broker    | Workbench |
| --------------------------- | --------------------- | ----------- | --------- | --------- |
| `github-broker-credentials` | Credential and policy | Read/write  | Read-only | No mount  |
| `github-box-capability`     | Box capability only   | Read/write  | Read-only | Read-only |

Volume directories are 0700 and files are 0400. The workbench never receives the
GitHub credential or policy. The broker's writable state stays in the separate
`github-broker-state` volume. Named volumes consume Docker-managed storage on the
host, but containers do not write into ordinary host directories.

The provisioner lives in `compose.yaml` under the `provision` profile.
Explicit `run broker-provision` enables that service; normal `up` does not run it.
Provisioning preserves an existing capability unless `--rotate` is given, and
refuses to change the existing box identity. Each Compose project should have its
own box identity and volumes. A box's namespace is `box/<boxId>/<topic>`; all
sessions and processes in that workbench share its authority.

## Start the services

After successful provisioning:

```sh
docker compose up --build -d
```

A running broker loads its first policy automatically. Restart it after later
policy changes. An invalid policy stops the broker while Workbench remains
available. Check `docker compose logs git-broker` for startup errors.
The broker's root filesystem is read-only, it has no Linux capabilities, and it
publishes no host port. No project or workbench-state volume is shared with it.

The services communicate over a private internal network. The broker has a
separate network for GitHub egress; the workbench retains its ordinary development
network. Neither service has the Docker socket. These are container isolation
boundaries; the broker itself, its Git implementation, and the Docker Desktop
host remain trusted.

If migrating from the earlier host-directory setup, provision the named volumes
with the same box ID and repository grants, then recreate the services with
`up --build --force-recreate -d`. The existing broker-state volume preserves branch
ownership. Old host output files are no longer read or mounted; remove obsolete
copies yourself after verifying the new setup if desired. Recreating the workbench
stops its shells but preserves project files and saved layouts.

## Verify access and push

Inside a workbench terminal, use an existing clone of the approved repository or
clone its public HTTPS URL. Configure only the push URL:

```sh
git remote set-url --push origin box::OWNER/REPO
git ls-remote box::OWNER/REPO
```

The ref listing checks broker authentication, GitHub access, and repository identity
without changing GitHub. Fetch stays on the original GitHub HTTPS URL.

For a test push in a designated repository, with `boxId` set to `local`:

```sh
git switch -c box/local/auth-smoke
git commit --allow-empty -m 'Verify broker publishing'
git push --dry-run -u origin HEAD
git push -u origin HEAD
```

The last command creates the remote branch and upstream tracking. It can trigger
that repository's normal push workflows. Keep this branch or remove it manually
through GitHub; the broker intentionally cannot delete branches. Subsequent
commits use ordinary `git push` or lazygit's normal **P** binding. Git commit
identity remains your configured author/committer identity; App-authenticated API
operations such as PR creation use the App/bot identity.

With that new commit still ahead of the base branch, `git push origin HEAD:main`
should fail with a broker namespace rejection. Other boxes' namespaces, tags,
branch deletions, non-fast-forward updates, and unowned existing branches are also
rejected. An existing matching prefix does not make a branch owned by the box.

GitHub branch rules or insufficient GitHub permissions can reject a push even after
the broker validates it. Failures are reported through Git/lazygit without raw
GitHub error bodies or credential values. Redirects are disabled, so a repository
rename or transfer requires updating the trusted grant. A failed or interrupted
push can have an uncertain upstream outcome: fetch and inspect before retrying.

## Update grants, revoke, and rotate

Set the provisioning environment variables again when using a new shell. Change
`WORKBENCH_GITHUB_REPOSITORIES` to update grants; `[]` revokes all publishing grants.
Stop the broker while updating its policy and credentials, provision again through
stdin, then start it again:

```sh
docker compose stop git-broker
docker compose run --build --rm -T broker-provision < "/absolute/path/to/the-app-private-key.pem"
docker compose up -d git-broker
```

To invalidate a copied capability, use `broker-provision --rotate` in that same
sequence. It still reads the key from stdin. Existing workbench terminals can keep
running: directory volume mounts expose updated files, the helper rereads its
capability on each invocation, and starting the broker reloads its key and policy.
The continuing workbench intentionally receives the replacement capability;
rotation does not revoke its access. To revoke access immediately, stop the broker
or remove its grants and reload it. App key revocation is managed through GitHub.

Keep all three named volumes. Removing broker state does not safely adopt existing
branches: they will be rejected until trusted reconciliation is performed. Removing
the credentials or capability volumes requires provisioning again. Avoid
`docker compose down --volumes` unless you intend to remove those credentials,
ownership metadata, and the workbench's project/state data.

There is one broker process per state directory. Full bundles remain limited to
8 MiB; private repositories, large/shallow repositories, multi-ref pushes, and
production recovery tooling are deferred.

## Create a pull request

After changing the App permissions, rebuild and start the services using your
usual Compose project name:

```sh
docker compose up --build -d
```

Inside a workbench terminal, push the branch first, then run:

```sh
git push -u origin HEAD
box gh pr create --title "Describe the change" --body-file ./pr-description.md --draft
```

The command prints the PR URL. Add `--json` for
`{"number":123,"url":"https://github.com/OWNER/REPO/pull/123","created":true}`.
Omit `--body-file` for an empty description. Files are read inside the workbench;
no host toolchain is required.

The CLI derives the current branch and selects its push remote using Git's
branch pushRemote, remote.pushDefault, tracking remote, then origin precedence.
That remote must have exactly one `box::OWNER/REPO` push URL. Detached HEAD is
rejected. The command does not commit, push, open a browser, or modify existing
PRs.

The broker requires a recorded owned branch in this box's namespace, a granted
repository, and a head that exists upstream. By default, only the repository's
current default branch is allowed as the PR base. `--base BRANCH` selects a base
but cannot broaden that policy. To allow additional bases, include an explicit
`baseBranches` list in each applicable `WORKBENCH_GITHUB_REPOSITORIES` entry:

```json
[
  {
    "id": "OWNER/REPO",
    "repositoryId": 123456,
    "installationId": 789012,
    "baseBranches": ["main", "release"]
  }
]
```

Re-run provisioning and restart the broker as described above when changing this
grant. An explicit list replaces the default policy; an empty list disables PR
creation for that repository. Omitted `--base` still selects the default branch,
which must be allowed.

Repeated calls return an existing open PR for the same repository and head
without changing its title, body, or draft status (`created:false`). If that PR
targets a different or disallowed base, the command reports a conflict.
Concurrent creation and uncertain create responses are reconciled by checking
for an existing PR before reporting failure. Creation/find metadata is audited;
PR bodies and credentials are not logged. PRs use the App/bot or token owner identity.

The broker uses GitHub's
[create/list pull request API](https://docs.github.com/en/rest/pulls/pulls).
PR editing, merging, reviews, private repositories, and authenticated use of
the actual `gh` executable remain outside this implementation.
