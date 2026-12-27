import { readFileSync } from "node:fs"
import { AtRoot } from "./config"
import { Digest } from "./package"

export type Entry = { name: string; revision: number; digest: string }
export type Alias = { name: string; target: string }
export type Build = { client: string; registry: string; etag: string }
type Index = {
	packages: Record<string, [number, string]>
	aliases: Record<string, string>
}

const Source = readFileSync(AtRoot("client", "source.luau"), "utf8").trim()

function Literal(Value: string) {
	if (!/^[a-zA-Z0-9\-_.@:/[\]]+$/.test(Value)) throw new Error("Invalid registry entry.")
	return JSON.stringify(Value)
}

export function BuildClient(Origin: string, Entries: Entry[], Aliases: Alias[]): Build {
	return BuildFromIndex(Origin, {
		packages: Object.fromEntries(
			Entries.map((Entry) => [
				Entry.name,
				[Entry.revision, Entry.digest] as [number, string],
			]),
		),
		aliases: Object.fromEntries(Aliases.map((Alias) => [Alias.name, Alias.target])),
	})
}

export function BuildFromIndex(Origin: string, Index: Index): Build {
	const Client = [
		"local Packages = {",
		...Object.entries(Index.packages).map(
			([Name, [Revision, Digest]]) =>
				`\t[${Literal(Name)}] = { ${Revision}, ${Literal(Digest)} },`,
		),
		"}",
		"",
		"local Aliases = {",
		...Object.entries(Index.aliases).map(
			([Name, Target]) => `\t[${Literal(Name)}] = ${Literal(Target)},`,
		),
		"}",
		"",
		"local function CreateClient()",
		Source.split("\n")
			.map((Line) => (Line ? "\t" + Line : ""))
			.join("\n"),
		"end",
		"",
		`return CreateClient()(${Literal(Origin)}, Packages, Aliases)`,
		"",
	].join("\n")

	return {
		client: Client,
		registry: JSON.stringify(Index),
		etag: `"${Digest(Client)}"`,
	}
}
