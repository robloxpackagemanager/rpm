import { readFileSync } from "node:fs"
import { relative, resolve } from "node:path"

export const Root = resolve(import.meta.dir, "..")
export const AtRoot = (...Parts: string[]) => resolve(Root, ...Parts)

export function ReadSettings(Env: Record<string, string | undefined>, Demo = false) {
	const Port = Number(Env.PORT || 3473)
	if (!Number.isInteger(Port) || Port < 1 || Port > 65535) throw new Error("Choose a valid PORT.")

	const Url = new URL(Env.RPM_ORIGIN || `http://127.0.0.1:${Port}`)
	const Local = ["127.0.0.1", "localhost", "[::1]"].includes(Url.hostname)
	if (Url.protocol !== "https:" && !(Local && Url.protocol === "http:")) {
		throw new Error("Use HTTPS for the public registry.")
	}
	if (Url.username || Url.password || Url.search || Url.hash || Url.pathname !== "/") {
		throw new Error("RPM_ORIGIN must contain just a protocol, hostname and optional port.")
	}
	if (Demo && !Local) throw new Error("Run the demo on localhost.")
	const DemoDirectory = AtRoot("data", "demo")
	const Directory = resolve(Env.RPM_DATA || AtRoot("data", "registry"))
	if (!Demo && !relative(DemoDirectory, Directory)) {
		throw new Error("Choose an RPM_DATA directory separate from the demo.")
	}

	const {
		GITHUB_APP_ID,
		GITHUB_APP_SLUG,
		GITHUB_CLIENT_ID,
		GITHUB_CLIENT_SECRET,
		GITHUB_PRIVATE_KEY_FILE,
		GITHUB_WEBHOOK_SECRET,
	} = Env
	const Provided = [
		GITHUB_APP_ID,
		GITHUB_APP_SLUG,
		GITHUB_CLIENT_ID,
		GITHUB_CLIENT_SECRET,
		GITHUB_PRIVATE_KEY_FILE,
		GITHUB_WEBHOOK_SECRET,
	].filter(Boolean)

	if (!Demo && Provided.length && Provided.length !== 6) {
		throw new Error("Complete the GitHub App settings in .env or remove all six.")
	}

	const GitHubApp =
		!Demo && Provided.length === 6
			? {
					appId: GITHUB_APP_ID!,
					slug: GITHUB_APP_SLUG!,
					clientId: GITHUB_CLIENT_ID!,
					clientSecret: GITHUB_CLIENT_SECRET!,
					privateKey: readFileSync(GITHUB_PRIVATE_KEY_FILE!, "utf8"),
					webhookSecret: GITHUB_WEBHOOK_SECRET!,
				}
			: null

	return {
		port: Port,
		origin: Url.origin,
		demo: Demo,
		github: GitHubApp,
		directory: Demo ? DemoDirectory : Directory,
	}
}

export type Settings = ReturnType<typeof ReadSettings>
export type GitHubConfig = NonNullable<Settings["github"]>
