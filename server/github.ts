import { createAppAuth } from "@octokit/auth-app"
import type { GitHubConfig } from "./config"
import {
	ManifestLimit,
	ParseManifest,
	Problem,
	RepoPattern,
	ScopePattern,
	SourceLimit,
	TextFile,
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
	installation(Id: number, Repo: number): Promise<string>
}

type Request = (Url: string, Init: RequestInit) => Promise<Response>

function Credentials(Config: GitHubConfig): Credentials {
	const Auth = createAppAuth({ appId: Config.appId, privateKey: Config.privateKey })
	return {
		async app() {
			return (await Auth({ type: "app" })).token
		},
		async installation(Id, Repo) {
			return (
				await Auth({
					type: "installation",
					installationId: Id,
					repositoryIds: [Repo],
					permissions: { contents: "read" },
				})
			).token
		},
	}
}

export function ParseRepo(Input: string) {
	const Path = Input.trim()
		.replace(/^https:\/\/github\.com\//i, "")
		.replace(/\/$/, "")
	const [Owner, Name, ...Extra] = Path.split("/")
	if (
		!ScopePattern.test(Owner.toLowerCase()) ||
		!Name ||
		!RepoPattern.test(Name) ||
		Name === "." ||
		Name === ".." ||
		Extra.length
	) {
		throw new Problem("Enter the GitHub repository as owner/repo.")
	}
	return Path.toLowerCase()
}

async function ReadBounded(Response: Response, Limit: number) {
	if (!Response.body) throw new Problem("GitHub returned an empty file.", 422)
	const Reader = Response.body.getReader()
	const Parts: Uint8Array[] = []
	let Size = 0
	for (;;) {
		const { value: Value, done: Done } = await Reader.read()
		if (Done) break
		Size += Value.byteLength
		if (Size > Limit) {
			await Reader.cancel()
			throw new Problem(`File exceeds ${Limit} bytes.`, 413)
		}
		Parts.push(Value)
	}
	return TextFile(Buffer.concat(Parts), Limit)
}

export class GitHub {
	private Pending = new Map<string, Promise<Listing>>()

	constructor(
		readonly Config: GitHubConfig,
		private readonly Store: Registry,
		private readonly Request: Request = fetch,
		private readonly Auth: Credentials = Credentials(Config),
	) {}

	private async Api(Path: string, Token: string, Raw = false) {
		const Response = await this.Request("https://api.github.com" + Path, {
			headers: {
				"User-Agent": "rpm-registry",
				Authorization: `Bearer ${Token}`,
				Accept: Raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
				"X-GitHub-Api-Version": "2026-03-10",
			},
			signal: AbortSignal.timeout(12000),
			redirect: "error",
		})
		if (Response.status === 404)
			throw new Problem("GitHub couldn't find that repository, installation or file.", 404)
		if (Response.status === 401) throw new Problem("Sign in to GitHub again.", 401)
		if (
			Response.status === 429 ||
			(Response.headers.get("x-ratelimit-remaining") === "0" && !Response.ok)
		) {
			throw new Problem("GitHub is limiting requests. Try again later.", 429)
		}
		if (!Response.ok)
			throw new Problem("GitHub couldn't read this repository. Check the app's access.", 502)
		return Response
	}

	async SignIn(Code: string, Verifier: string, Callback: string): Promise<Viewer> {
		const Result = await this.Request("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: { Accept: "application/json" },
			body: new URLSearchParams({
				client_id: this.Config.clientId,
				client_secret: this.Config.clientSecret,
				redirect_uri: Callback,
				code: Code,
				code_verifier: Verifier,
			}),
			signal: AbortSignal.timeout(12000),
			redirect: "error",
		})
		const Token = ((await Result.json()) as { access_token?: string }).access_token
		if (!Result.ok || !Token) throw new Problem("GitHub sign-in failed. Please try again.", 401)
		const User = (await (await this.Api("/user", Token)).json()) as {
			login: string
			id: number
		}
		if (!Number.isSafeInteger(User.id) || !User.login)
			throw new Problem("GitHub didn't return an account.", 401)
		return { id: User.id, login: User.login, token: Token }
	}

	Publish(Input: string, Viewer: Viewer) {
		return this.Sync(ParseRepo(Input), Viewer)
	}

	Update(RepoId: number, installation: number) {
		const Known = this.Store.Repository(RepoId)
		if (!Known || Known.installation_id !== installation)
			throw new Problem("Unknown installation.", 403)
		return this.Sync(Known.repo, undefined, Known)
	}

	private async Sync(Repo: string, Viewer?: Viewer, Known?: Repository) {
		// Read the branch tip after earlier updates finish, even for out-of-order deliveries.
		const Previous = this.Pending.get(Repo)
		const Next = Promise.resolve(Previous)
			.catch(() => {})
			.then(() => this.ImportRepository(Repo, Viewer, Known))
		this.Pending.set(Repo, Next)
		try {
			return await Next
		} finally {
			if (this.Pending.get(Repo) === Next) this.Pending.delete(Repo)
		}
	}

	private async ImportRepository(Repo: string, Viewer?: Viewer, Known?: Repository) {
		const Route = `/repos/${Repo}`
		const AppToken = await this.Auth.app()
		const Installation = (await (await this.Api(Route + "/installation", AppToken)).json()) as {
			id: number
		}
		if (
			!Number.isSafeInteger(Installation.id) ||
			(Known && Known.installation_id !== Installation.id)
		) {
			throw new Problem("Reconnect this repository to RPM.", 403)
		}
		const Token =
			Viewer?.token ??
			(Known && (await this.Auth.installation(Installation.id, Known.repo_id)))
		if (!Token) throw new Problem("Sign in before publishing.", 401)
		const Info = (await (await this.Api(Route, Token)).json()) as Repo
		if (
			Info.private !== false ||
			Info.visibility !== "public" ||
			Info.full_name.toLowerCase() !== Repo
		) {
			throw new Problem("Choose a public GitHub repository.", 403)
		}
		if (
			Viewer &&
			Info.owner.id !== Viewer.id &&
			!(Info.owner.type === "Organization" && Info.permissions?.admin)
		) {
			throw new Problem(
				"Only the owner or an organization repository admin can publish this package.",
				403,
			)
		}
		if (Known && (Known.repo_id !== Info.id || Known.owner_id !== Info.owner.id)) {
			throw new Problem("Repository ownership changed. Publishing paused.", 403)
		}

		const Branch = Info.default_branch
		const Ref = Branch.split("/").map(encodeURIComponent).join("/")
		const Tip = (await (await this.Api(`${Route}/git/ref/heads/${Ref}`, Token)).json()) as {
			object: { sha: string }
		}
		const Sha = Tip.object.sha
		if (!/^[a-f0-9]{40}$/.test(Sha)) throw new Problem("GitHub didn't return a commit.", 502)

		const Read = async (Path: string, Limit: number) => {
			const Response = await this.Api(`${Route}/contents/${Path}?ref=${Sha}`, Token, true)
			return ReadBounded(Response, Limit)
		}

		const Manifest = ParseManifest(await Read("rpm.json", ManifestLimit))
		const Source = await Read(Manifest.main, SourceLimit)
		return this.Store.Publish({
			owner: Info.owner.login.toLowerCase(),
			manifest: Manifest,
			source: Source,
			sha: Sha,
			repository: {
				repo: Repo,
				repo_id: Info.id,
				owner_id: Info.owner.id,
				installation_id: Installation.id,
				branch: Branch,
			},
		})
	}
}
