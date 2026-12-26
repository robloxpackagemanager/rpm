import { readFileSync } from "node:fs"
import { atRoot } from "./config"
import { digest } from "./package"

export type Entry = { name: string; revision: number; digest: string }
export type Alias = { name: string; target: string }
export type Build = { client: string; registry: string; etag: string }

const source = readFileSync(atRoot("client", "source.luau"), "utf8").trim()
const lune = readFileSync(atRoot("client", "lune.luau"), "utf8").trim()

function literal(value: string) {
  if (!/^[a-zA-Z0-9\-_.@:/[\]]+$/.test(value)) throw new Error("Invalid registry entry.")
  return JSON.stringify(value)
}

export function build(origin: string, entries: Entry[], aliases: Alias[]): Build {
  const packages = Object.fromEntries(entries.map((e) => [e.name, [e.revision, e.digest]]))
  const names = Object.fromEntries(aliases.map((a) => [a.name, a.target]))

  const client = [
    "local packages = {",
    ...entries.map((e) => `\t[${literal(e.name)}] = { ${e.revision}, ${literal(e.digest)} },`),
    "}",
    "",
    "local aliases = {",
    ...aliases.map((a) => `\t[${literal(a.name)}] = ${literal(a.target)},`),
    "}",
    "",
    "local function client()",
    source,
    "end",
    "",
    "local function defaultHost()",
    lune,
    "end",
    "",
    "local host = ...",
    `return client()(${literal(origin)}, packages, aliases, host or defaultHost())`,
    "",
  ].join("\n")

  return {
    client,
    registry: JSON.stringify({ packages, aliases: names }),
    etag: `"${digest(client)}"`,
  }
}
