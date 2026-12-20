import type { PullSummary } from "../../../packages/protocol/src/workspace.js";
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { PullRequestRequest } from "./protocol.js";
import { BrokerError, isOid } from "./protocol.js";

type GitHubRepository = {
  id: string;
  repositoryId: number;
  installationId?: number;
  baseBranches?: string[];
};
class InvalidInstallationPermissions extends BrokerError {}
interface Token {
  basic?: boolean;
  token: string;
  expiresAt: number;
}

abstract class GitHubClient {
  constructor(private readonly fetcher: typeof fetch) {}
  protected abstract pullRequestToken(
    repository: GitHubRepository,
  ): Promise<string>;
  protected async api(path: string, authorization: string, body?: unknown) {
    let response: Response;
    try {
      response = await this.fetcher(`https://api.github.com${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2026-03-10",
          "User-Agent": "workbench-git-broker",
          Authorization: `Bearer ${authorization}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new BrokerError(
        "GitHub request failed; check broker connectivity and credentials",
        502,
      );
    }
    if (response.status === 422 && path.endsWith("/access_tokens"))
      throw new InvalidInstallationPermissions(
        "GitHub rejected installation permissions (422)",
        502,
      );
    if (!response.ok)
      throw new BrokerError(
        `GitHub request denied (${response.status}); check repository access and Contents / Pull requests permissions`,
        502,
      );
    try {
      return await response.json();
    } catch {
      throw new BrokerError("Invalid GitHub response", 502);
    }
  }
  protected async verify(repository: GitHubRepository, token: string) {
    const info = await this.api(
      `/repositories/${repository.repositoryId}`,
      token,
    );
    if (
      info?.id !== repository.repositoryId ||
      info.full_name !== repository.id ||
      info.private !== false
    )
      throw new BrokerError(
        "GitHub repository identity does not match its grant, or the repository is private",
        403,
      );
    return info;
  }
  protected abstract readToken(
    repository: GitHubRepository,
  ): Promise<Pick<Token, "token" | "basic">>;
  async summary(
    repository: GitHubRepository,
    number: number,
  ): Promise<PullSummary> {
    const { token, basic } = await this.readToken(repository);
    await this.verify(repository, token);
    const [owner, name] = repository.id.split("/");
    const result = await this.api("/graphql", token, {
      query: `query($owner:String!,$name:String!,$number:Int!){
        repository(owner:$owner,name:$name){databaseId isPrivate pullRequest(number:$number){
          title state isDraft headRefOid reviewDecision
          ${basic ? "" : "commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}"}
        }}
      }`,
      variables: { owner, name, number },
    });
    const repo = result?.data?.repository;
    const pr = repo?.pullRequest;
    if (
      repo?.databaseId !== repository.repositoryId ||
      repo.isPrivate !== false ||
      !pr ||
      typeof pr.title !== "string" ||
      typeof pr.isDraft !== "boolean" ||
      !["MERGED", "OPEN", "CLOSED"].includes(pr.state) ||
      !isOid(pr.headRefOid)
    )
      throw new BrokerError("Pull request unavailable", 502);
    const errors = (field: string) =>
      result.errors?.some(
        (e: { path?: string[] }) => !e.path || e.path.includes(field),
      );
    const commit = pr.commits?.nodes?.[0]?.commit;
    const rollup = commit?.statusCheckRollup;
    return {
      title: pr.title,
      headOid: pr.headRefOid,
      state:
        pr.state === "OPEN" && pr.isDraft ? "draft" : pr.state.toLowerCase(),
      review: errors("reviewDecision")
        ? "unknown"
        : pr.reviewDecision === null
          ? "none"
          : pr.reviewDecision === "APPROVED"
            ? "approved"
            : pr.reviewDecision === "CHANGES_REQUESTED"
              ? "changes requested"
              : pr.reviewDecision === "REVIEW_REQUIRED"
                ? "review required"
                : "unknown",
      checks:
        errors("commits") || commit?.oid !== pr.headRefOid
          ? "unknown"
          : rollup === null
            ? "none"
            : rollup?.state === "SUCCESS"
              ? "passed"
              : ["ERROR", "FAILURE"].includes(rollup?.state)
                ? "failed"
                : ["EXPECTED", "PENDING"].includes(rollup?.state)
                  ? "pending"
                  : "unknown",
    };
  }
  async createPullRequest(
    repository: GitHubRepository,
    request: PullRequestRequest,
  ) {
    const token = await this.pullRequestToken(repository);
    const info = await this.verify(repository, token);
    const path = `/repos/${repository.id}`;
    const owner = repository.id.split("/")[0];
    const find = async () => {
      const result = await this.api(
        `${path}/pulls?state=open&head=${encodeURIComponent(owner + ":" + request.head)}&per_page=100`,
        token,
      );
      if (!Array.isArray(result))
        throw new BrokerError("Invalid GitHub PR response", 502);
      return result.find(
        (pr) =>
          pr.head?.ref === request.head &&
          pr.head?.repo?.id === repository.repositoryId &&
          pr.base?.repo?.id === repository.repositoryId,
      );
    };
    const base = request.base ?? info?.default_branch;
    const allowed = repository.baseBranches ?? [info?.default_branch];
    if (typeof base !== "string" || !allowed.includes(base))
      throw new BrokerError(
        "PR base branch is not allowed by the repository grant",
        403,
      );
    let pr = await find();
    let created = false;
    if (!pr) {
      try {
        pr = await this.api(path + "/pulls", token, {
          title: request.title,
          body: request.body,
          head: request.head,
          base,
          draft: request.draft,
        });
        created = true;
      } catch (error) {
        // Reconcile a racing create or a response lost after GitHub accepted it.
        pr = await find();
        if (!pr) throw error;
      }
    }
    if (!created && (!allowed.includes(pr.base?.ref) || pr.base?.ref !== base))
      throw new BrokerError(
        "An open PR already exists for this head with a different or disallowed base",
        409,
      );
    if (
      !Number.isSafeInteger(pr.number) ||
      pr.number < 1 ||
      pr.html_url !== `https://github.com/${repository.id}/pull/${pr.number}`
    )
      throw new BrokerError("Invalid GitHub PR response", 502);
    return { number: pr.number as number, url: pr.html_url as string, created };
  }
}

export function parsePat(input: Buffer) {
  const token = input.toString("utf8").replace(/\r?\n$/, "");
  if (!/^github_pat_[A-Za-z0-9_]{20,8192}$/.test(token))
    throw new Error("Expected a fine-grained GitHub personal access token");
  return token;
}

export class GitHubPat extends GitHubClient {
  private readonly pat: string;
  constructor(file: string, fetcher: typeof fetch = fetch) {
    super(fetcher);
    if (typeof file !== "string" || !isAbsolute(file))
      throw new Error("Invalid GitHub token file");
    this.pat = parsePat(readFileSync(file));
  }
  protected async readToken() {
    return { token: this.pat };
  }
  protected async pullRequestToken() {
    return this.pat;
  }
  async token(repository: GitHubRepository) {
    await this.verify(repository, this.pat);
    return this.pat;
  }
  invalidate() {
    /* Static credentials are replaced by reprovisioning. */
  }
}

export class GitHubApp extends GitHubClient {
  private readonly key;
  private readonly cache = new Map<string, Promise<Token>>();
  constructor(
    private readonly appId: string,
    privateKeyFile: string,
    fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    super(fetcher);
    if (
      typeof appId !== "string" ||
      !/^[a-zA-Z0-9_.-]{1,100}$/.test(appId) ||
      typeof privateKeyFile !== "string" ||
      !isAbsolute(privateKeyFile)
    )
      throw new Error("Invalid GitHub App configuration");
    this.key = createPrivateKey(readFileSync(privateKeyFile));
    if (this.key.asymmetricKeyType !== "rsa")
      throw new Error("GitHub App key must be an RSA private key");
  }
  private jwt() {
    const now = Math.floor(this.now() / 1000);
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const payload = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: this.appId })}`;
    return (
      payload +
      "." +
      sign("RSA-SHA256", Buffer.from(payload), this.key).toString("base64url")
    );
  }
  private async mint(
    repository: GitHubRepository,
    scope: "git" | "create" | "read" | "basic",
  ): Promise<Token> {
    const permission = scope === "git" ? "contents" : "pull_requests";
    const permissions: Record<string, string> =
      scope === "read"
        ? {
            pull_requests: "read",
            checks: "read",
            statuses: "read",
            contents: "read",
          }
        : { [permission]: scope === "basic" ? "read" : "write" };
    const result = await this.api(
      `/app/installations/${repository.installationId}/access_tokens`,
      this.jwt(),
      {
        repository_ids: [repository.repositoryId],
        permissions,
      },
    );
    const expiresAt = Date.parse(result?.expires_at);
    if (
      !result ||
      typeof result.token !== "string" ||
      !/^[\x21-\x7e]{20,8192}$/.test(result.token) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= this.now() + 120_000 ||
      expiresAt > this.now() + 7_200_000 ||
      Object.entries(permissions).some(
        ([key, value]) => result.permissions?.[key] !== value,
      ) ||
      (result.permissions.metadata !== undefined &&
        result.permissions.metadata !== "read") ||
      Object.keys(result.permissions).some(
        (p) => p !== "metadata" && !Object.hasOwn(permissions, p),
      )
    )
      throw new BrokerError(
        "GitHub returned an invalid or overly broad installation token",
        502,
      );
    if (scope === "git") await this.verify(repository, result.token);
    return { token: result.token, expiresAt, basic: scope === "basic" };
  }
  protected async pullRequestToken(repository: GitHubRepository) {
    return (await this.mint(repository, "create")).token;
  }
  private cacheKey(repository: GitHubRepository) {
    return `${repository.installationId}:${repository.repositoryId}:${repository.id}`;
  }
  invalidate(repository: GitHubRepository) {
    this.cache.delete(this.cacheKey(repository));
  }
  protected override readToken(repository: GitHubRepository) {
    return this.cachedToken(repository, true);
  }
  async token(repository: GitHubRepository) {
    return (await this.cachedToken(repository, false)).token;
  }
  private async cachedToken(
    repository: GitHubRepository,
    read: boolean,
  ): Promise<Token> {
    const key = (read ? "read:" : "") + this.cacheKey(repository);
    let entry = this.cache.get(key);
    if (entry) {
      const cached = await entry;
      if (cached.expiresAt > this.now() + 120_000) return cached;
      if (this.cache.get(key) === entry) this.cache.delete(key);
      return this.cachedToken(repository, read);
    }
    entry = this.mint(repository, read ? "read" : "git").catch((error) => {
      // Older installations may lack Checks and Commit statuses access.
      if (read && error instanceof InvalidInstallationPermissions)
        return this.mint(repository, "basic");
      throw error;
    });
    this.cache.set(key, entry);
    try {
      return await entry;
    } catch (error) {
      if (this.cache.get(key) === entry) this.cache.delete(key);
      throw error;
    }
  }
}
