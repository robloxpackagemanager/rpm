import { createAppAuth } from "@octokit/auth-app"
import type { GitHubConfig } from "./config"
import { Problem } from "./package"
import { ParseRepo, RepositoryReader, type Request } from "./repositories"
import type { Listing, Registry, Repository } from "./registry"

export type Viewer = { login: string; id: number; token: string }
type Credentials = {
	app(): Promise<string>
	installation(Id: number, Repo: number): Promise<string>
}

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

export class GitHub {
	private readonly Reader: RepositoryReader
	private readonly Pending = new Map<string, Promise<Listing>>()

	constructor(
		readonly Config: GitHubConfig,
		private readonly Store: Registry,
		private readonly Request: Request = fetch,
		private readonly Auth: Credentials = Credentials(Config),
	) {
		this.Reader = new RepositoryReader(Store, Request)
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
		const User = (await (await this.Reader.Api("/user", Token)).json()) as {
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

	Update(RepoId: number, Installation: number) {
		const Known = this.Store.Repository(RepoId)
		if (!Known || Known.installation_id !== Installation)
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
		const Installation = (await (
			await this.Reader.Api(Route + "/installation", AppToken)
		).json()) as {
			id: number
		}
		if (
			!Number.isSafeInteger(Installation.id) ||
			(Known && Known.installation_id !== Installation.id)
		) {
			throw new Problem("Reconnect this repository to RPM.", 403)
		}
		if (Viewer) {
			return this.Reader.Import(Repo, {
				kind: "publish",
				viewerId: Viewer.id,
				token: Viewer.token,
				installation: Installation.id,
			})
		}
		if (!Known) throw new Problem("Sign in before publishing.", 401)
		const Token = await this.Auth.installation(Installation.id, Known.repo_id)
		return this.Reader.Import(Repo, {
			kind: "push",
			known: Known,
			token: Token,
			installation: Installation.id,
		})
	}
}
