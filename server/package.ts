import { createHash } from "node:crypto"
import { readFileSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, relative, resolve } from "node:path"

export const SourceLimit = 1024 * 1024
export const ManifestLimit = 8192
export const ScopePattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/
export const NamePattern = /^[a-z][a-z0-9_-]{0,47}$/
export const RepoPattern = /^[a-zA-Z0-9_.-]{1,100}$/

export class Problem extends Error {
	constructor(
		Message: string,
		readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 502 | 503 = 400,
	) {
		super(Message)
	}
}

export function Digest(Source: string) {
	return createHash("sha256").update(Source).digest("hex")
}

export function PackageName(Owner: string, Name: string) {
	if (!ScopePattern.test(Owner) || !NamePattern.test(Name)) {
		throw new Problem(
			"Use a lowercase package name with letters, digits, underscores or hyphens.",
		)
	}
	return `@${Owner}/${Name}`
}

export function ParseManifest(Body: string) {
	if (Buffer.byteLength(Body) > ManifestLimit) throw new Problem("rpm.json exceeds 8 KiB.", 413)
	let Data
	try {
		Data = JSON.parse(Body)
	} catch {
		throw new Problem("Check the JSON in rpm.json.")
	}
	if (!Data || typeof Data !== "object" || Array.isArray(Data)) {
		throw new Problem("rpm.json must contain an object.")
	}
	const { name: Name, main: Main, description: Description = "", version: Version } = Data
	if (typeof Name !== "string" || !NamePattern.test(Name)) {
		throw new Problem("Start the name with a lowercase letter. Use up to 48 characters.")
	}
	if (
		typeof Main !== "string" ||
		Main.length > 180 ||
		!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.lua[u]?$/.test(Main)
	) {
		throw new Problem("Set main to a relative path such as src/init.luau.")
	}
	if (
		typeof Description !== "string" ||
		Description.length > 180 ||
		/[\u0000-\u001f]/.test(Description)
	) {
		throw new Problem("Keep the description on one line, up to 180 characters.")
	}
	if (
		Version !== undefined &&
		(typeof Version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(Version))
	) {
		throw new Problem("Use a version like 1.0.0 or omit it.")
	}
	if (
		Data.dependencies != null &&
		(typeof Data.dependencies !== "object" || Object.keys(Data.dependencies).length)
	) {
		throw new Problem("Remove dependencies from rpm.json and call rpm.require in the module.")
	}
	return {
		name: Name,
		main: Main,
		description: Description.trim(),
		version: typeof Version === "string" ? Version : null,
	}
}

export type Manifest = ReturnType<typeof ParseManifest>

export function TextFile(Bytes: Uint8Array, Limit: number) {
	if (Bytes.length > Limit) throw new Problem(`File exceeds ${Limit} bytes.`, 413)
	let Source
	try {
		Source = new TextDecoder("utf-8", { fatal: true }).decode(Bytes)
	} catch {
		throw new Problem("Use UTF-8 for package files.")
	}
	if (!Source.trim() || Source.includes("\0"))
		throw new Problem("The package file is empty or contains binary data.")
	return Source
}

export function LocalFile(Folder: string, Name: string, Limit: number) {
	const File = realpathSync(resolve(Folder, Name))
	const Path = relative(realpathSync(Folder), File)
	const Info = statSync(File)
	if (isAbsolute(Path) || Path.startsWith("..") || !Info.isFile() || Info.size > Limit) {
		throw new Problem(`Check the path and size of ${Name}.`)
	}
	return TextFile(readFileSync(File), Limit)
}

export function ReadLocal(Folder: string) {
	const Manifest = ParseManifest(LocalFile(Folder, "rpm.json", ManifestLimit))
	const Source = LocalFile(Folder, Manifest.main, SourceLimit)
	return { manifest: Manifest, source: Source }
}
