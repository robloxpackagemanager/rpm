import {
	ManifestLimit,
	ParseManifest,
	Problem,
	RepoPattern,
	ScopePattern,
	SourceLimit,
	TextFile,
} from "./package"
import type { Registry, Repository } from "./registry"

type Repo = {
	id: number
	owner: { id: number; login: string; type: string }
	full_name: string
	private: boolean
	visibility: string
	default_branch: string
	permissions?: { admin?: boolean }
}

export type Request = (Url: string, Init: RequestInit) => Promise<Response>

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

type Access =
	| { kind: "demo" }
	| { kind: "publish"; token: string; installation: number; viewerId: number }
	| { kind: "push"; token: string; installation: number; known: Repository }

export class RepositoryReader {
	constructor(
		private readonly Store: Registry,
		private readonly Request: Request = fetch,
	) {}

	async Api(Path: string, Token?: string, Raw = false) {
		const Response = await this.Request("https://api.github.com" + Path, {
			headers: {
				"User-Agent": "rpm-registry",
				...(Token ? { Authorization: `Bearer ${Token}` } : {}),
				Accept: Raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
				"X-GitHub-Api-Version": "2026-03-10",
			},
			signal: AbortSignal.timeout(12000),
			redirect: "error",
		})
		if (Response.status === 404 && Path.includes("/contents/rpm.json?"))
			throw new Problem("Add rpm.json to the repository root on the default branch.", 404)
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

	async Import(Input: string, Access: Access) {
		const Repo = ParseRepo(Input)
		const Route = `/repos/${Repo}`
		const Token = Access.kind === "demo" ? undefined : Access.token
		const Info = (await (await this.Api(Route, Token)).json()) as Repo
		if (
			Info.private !== false ||
			Info.visibility !== "public" ||
			Info.full_name.toLowerCase() !== Repo
		) {
			throw new Problem("Choose a public GitHub repository.", 403)
		}
		if (
			Access.kind === "publish" &&
			Info.owner.id !== Access.viewerId &&
			!(Info.owner.type === "Organization" && Info.permissions?.admin)
		) {
			throw new Problem(
				"Only the owner or an organization repository admin can publish this package.",
				403,
			)
		}
		if (
			Access.kind === "push" &&
			(Access.known.repo_id !== Info.id || Access.known.owner_id !== Info.owner.id)
		) {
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
				installation_id: Access.kind === "demo" ? null : Access.installation,
				branch: Branch,
			},
		})
	}
}
