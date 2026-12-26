import { createAppAuth } from "@octokit/auth-app"
import type { GitHubConfig } from "./config"
import {
  manifestLimit,
  parseManifest,
  Problem,
  repoPattern,
  scopePattern,
  sourceLimit,
  textFile,
} from "./package"
import type { Listing, Registry, Repository } from "./registry"

export type Viewer = { login: string; id: number; token: string }
type Repo = {
  id: number
  owner: { id: number; login: string; type: string }
  full_name: string
  private: boolean
  visibility: string
  default_branch: string
  permissions?: { admin?: boolean }
}

type Credentials = {
  app(): Promise<string>
  installation(id: number, repo: number): Promise<string>
}

type Request = (url: string, init: RequestInit) => Promise<Response>

function credentials(config: GitHubConfig): Credentials {
  const auth = createAppAuth({ appId: config.appId, privateKey: config.privateKey })
  return {
    async app() {
      return (await auth({ type: "app" })).token
    },
    async installation(id, repo) {
      return (
        await auth({
          type: "installation",
          installationId: id,
          repositoryIds: [repo],
          permissions: { contents: "read" },
        })
      ).token
    },
  }
}

export function parseRepo(input: string) {
  const path = input
    .trim()
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
  const [owner, name, ...extra] = path.split("/")
  if (
    !scopePattern.test(owner.toLowerCase()) ||
    !name ||
    !repoPattern.test(name) ||
    name === "." ||
    name === ".." ||
    extra.length
  ) {
    throw new Problem("Enter the GitHub repository as owner/repo.")
  }
  return path.toLowerCase()
}

async function readBounded(response: Response, limit: number) {
  if (!response.body) throw new Problem("GitHub returned an empty file.", 422)
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new Problem(`File exceeds ${limit} bytes.`, 413)
    }
    parts.push(value)
  }
  return textFile(Buffer.concat(parts), limit)
}

export class GitHub {
  private pending = new Map<string, Promise<Listing>>()

  constructor(
    readonly config: GitHubConfig,
    private readonly registry: Registry,
    private readonly request: Request = fetch,
    private readonly auth: Credentials = credentials(config),
  ) {}

  private async api(path: string, token: string, raw = false) {
    const response = await this.request("https://api.github.com" + path, {
      headers: {
        "User-Agent": "rpm-registry",
        Authorization: `Bearer ${token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10",
      },
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    })
    if (response.status === 404)
      throw new Problem("GitHub couldn't find that repository, installation or file.", 404)
    if (response.status === 401) throw new Problem("Sign in to GitHub again.", 401)
    if (
      response.status === 429 ||
      (response.headers.get("x-ratelimit-remaining") === "0" && !response.ok)
    ) {
      throw new Problem("GitHub is limiting requests. Try again later.", 429)
    }
    if (!response.ok)
      throw new Problem("GitHub couldn't read this repository. Check the app's access.", 502)
    return response
  }

  async signIn(code: string, verifier: string, callback: string): Promise<Viewer> {
    const result = await this.request("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: callback,
        code,
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    })
    const token = ((await result.json()) as { access_token?: string }).access_token
    if (!result.ok || !token) throw new Problem("GitHub sign-in failed. Please try again.", 401)
    const user = (await (await this.api("/user", token)).json()) as { login: string; id: number }
    if (!Number.isSafeInteger(user.id) || !user.login)
      throw new Problem("GitHub didn't return an account.", 401)
    return { id: user.id, login: user.login, token }
  }

  publish(input: string, viewer: Viewer) {
    return this.sync(parseRepo(input), viewer)
  }

  update(repoId: number, installation: number) {
    const known = this.registry.repository(repoId)
    if (!known || known.installation_id !== installation)
      throw new Problem("Unknown installation.", 403)
    return this.sync(known.repo, undefined, known)
  }

  private async sync(repo: string, viewer?: Viewer, known?: Repository) {
    // Read the branch tip after earlier updates finish, even for out-of-order deliveries.
    const previous = this.pending.get(repo)
    const next = Promise.resolve(previous)
      .catch(() => {})
      .then(() => this.import(repo, viewer, known))
    this.pending.set(repo, next)
    try {
      return await next
    } finally {
      if (this.pending.get(repo) === next) this.pending.delete(repo)
    }
  }

  private async import(repo: string, viewer?: Viewer, known?: Repository) {
    const route = `/repos/${repo}`
    const appToken = await this.auth.app()
    const installation = (await (await this.api(route + "/installation", appToken)).json()) as {
      id: number
    }
    if (
      !Number.isSafeInteger(installation.id) ||
      (known && known.installation_id !== installation.id)
    ) {
      throw new Problem("Reconnect this repository to RPM.", 403)
    }
    const token =
      viewer?.token ?? (known && (await this.auth.installation(installation.id, known.repo_id)))
    if (!token) throw new Problem("Sign in before publishing.", 401)
    const info = (await (await this.api(route, token)).json()) as Repo
    if (
      info.private !== false ||
      info.visibility !== "public" ||
      info.full_name.toLowerCase() !== repo
    ) {
      throw new Problem("Choose a public GitHub repository.", 403)
    }
    if (
      viewer &&
      info.owner.id !== viewer.id &&
      !(info.owner.type === "Organization" && info.permissions?.admin)
    ) {
      throw new Problem(
        "Only the owner or an organization repository admin can publish this package.",
        403,
      )
    }
    if (known && (known.repo_id !== info.id || known.owner_id !== info.owner.id)) {
      throw new Problem("Repository ownership changed. Publishing paused.", 403)
    }

    const branch = info.default_branch
    const ref = branch.split("/").map(encodeURIComponent).join("/")
    const tip = (await (await this.api(`${route}/git/ref/heads/${ref}`, token)).json()) as {
      object: { sha: string }
    }
    const sha = tip.object.sha
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Problem("GitHub didn't return a commit.", 502)

    const read = async (path: string, limit: number) => {
      const response = await this.api(`${route}/contents/${path}?ref=${sha}`, token, true)
      return readBounded(response, limit)
    }

    const manifest = parseManifest(await read("rpm.json", manifestLimit))
    const source = await read(manifest.main, sourceLimit)
    return this.registry.publish({
      owner: info.owner.login.toLowerCase(),
      manifest,
      source,
      sha,
      repository: {
        repo,
        repo_id: info.id,
        owner_id: info.owner.id,
        installation_id: installation.id,
        branch,
      },
    })
  }
}
