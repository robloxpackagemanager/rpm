import { readFileSync } from "node:fs"
import { AtRoot } from "./config"
import { Digest } from "./package"

export type Entry = { name: string; revision: number; digest: string }
export type Alias = { name: string; target: string }
export type Build = { client: string; registry: string; etag: string }

const Source = readFileSync(AtRoot("client", "source.luau"), "utf8").trim()

function Literal(Value: string) {
	if (!/^[a-zA-Z0-9\-_.@:/[\]]+$/.test(Value)) throw new Error("Invalid registry entry.")
	return JSON.stringify(Value)
}

export function BuildClient(Origin: string, Entries: Entry[], Aliases: Alias[]): Build {
	const Packages = Object.fromEntries(
		Entries.map((Entry) => [Entry.name, [Entry.revision, Entry.digest]]),
	)
	const Names = Object.fromEntries(Aliases.map((Alias) => [Alias.name, Alias.target]))

	const Client = [
		"local Packages = {",
		...Entries.map(
			(Entry) =>
				`\t[${Literal(Entry.name)}] = { ${Entry.revision}, ${Literal(Entry.digest)} },`,
		),
		"}",
		"",
		"local Aliases = {",
		...Aliases.map((Alias) => `\t[${Literal(Alias.name)}] = ${Literal(Alias.target)},`),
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
		registry: JSON.stringify({ packages: Packages, aliases: Names }),
		etag: `"${Digest(Client)}"`,
	}
}
