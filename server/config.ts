import { readFileSync } from "node:fs"
import { relative, resolve } from "node:path"

export const Root = resolve(import.meta.dir, "..")
export const AtRoot = (...Parts: string[]) => resolve(Root, ...Parts)

function ReadPort(Text: string, Name: string) {
	const Port = Number(Text)
	if (!Number.isInteger(Port) || Port < 1 || Port > 65535) {
		throw new Error(`Choose a valid ${Name}.`)
	}
	return Port
}

function ReadOrigin(Text: string, Name: string) {
	const Url = new URL(Text)
	if (
		!["http:", "https:"].includes(Url.protocol) ||
		Url.username ||
		Url.password ||
		Url.search ||
		Url.hash ||
		Url.pathname !== "/"
	) {
		throw new Error(`${Name} must contain just an HTTP or HTTPS origin.`)
	}
	return Url
}

export function ReadSettings(Env: Record<string, string | undefined>, Demo = false) {
	const Port = ReadPort(Env.PORT || "3473", "PORT")
	const Url = ReadOrigin(Env.RPM_ORIGIN || `http://127.0.0.1:${Port}`, "RPM_ORIGIN")
	const Local = ["127.0.0.1", "localhost", "[::1]"].includes(Url.hostname)
	if (Url.protocol !== "https:" && !Local) {
		throw new Error("Use HTTPS for the public registry.")
	}
	if (Demo && !Local) throw new Error("Run the demo on localhost.")

	const ReadOnly = Env.RPM_READONLY_ORIGIN
		? {
				origin: ReadOrigin(Env.RPM_READONLY_ORIGIN, "RPM_READONLY_ORIGIN").origin,
				port: ReadPort(Env.RPM_READONLY_PORT || "3475", "RPM_READONLY_PORT"),
			}
		: null
	if (ReadOnly && (ReadOnly.port === Port || ReadOnly.origin === Url.origin)) {
		throw new Error("Use separate ports and origins for reading and publishing.")
	}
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
		readOnly: ReadOnly,
		github: GitHubApp,
		directory: Demo ? DemoDirectory : Directory,
	}
}

export type Settings = ReturnType<typeof ReadSettings>
export type GitHubConfig = NonNullable<Settings["github"]>
