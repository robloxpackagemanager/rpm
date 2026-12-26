import { mkdirSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { Backup } from "./backup"
import { ReadSettings } from "./config"
import { Problem, ReadLocal } from "./package"
import { Registry } from "./registry"

const Args = process.argv.slice(2).filter((Arg) => Arg !== "--demo")
const [Command, Name, Value] = Args
const Config = ReadSettings(process.env, process.argv.includes("--demo"))
const Store = new Registry(Config.directory, Config.origin)

function Revision(Text: string) {
	if (!/^[1-9]\d*$/.test(Text) || !Number.isSafeInteger(Number(Text))) {
		throw new Problem("Use a positive revision number.")
	}
	return Number(Text)
}

async function Run() {
	switch (Command) {
		case "publish": {
			if (!Name || !Value) throw new Problem("Use publish <scope> <folder>.")
			const Package = await Store.Publish({ owner: Name, ...ReadLocal(Value) })
			console.log(`${Package.name} revision ${Package.revision}`)
			break
		}
		case "alias":
			if (!Name || !Value) throw new Problem("Use alias <short> <@owner/name>.")
			Store.Alias(Name, Value)
			break
		case "unalias":
			if (!Name) throw new Problem("Use unalias <short>.")
			Store.Unalias(Name)
			break
		case "block":
			if (!Name) throw new Problem("Use block <@owner/name> [revision].")
			Store.Block(Name, Value === undefined ? undefined : Revision(Value))
			break
		case "rollback":
			if (!Name || !Value) throw new Problem("Use rollback <@owner/name> <revision>.")
			Store.Rollback(Name, Revision(Value))
			break
		case "backup":
			if (!Name) throw new Problem("Use backup <new folder>.")
			Backup(Store, resolve(Name))
			console.log(resolve(Name))
			break
		case "reports":
			console.table(Store.Db.query("SELECT * FROM reports WHERE resolved IS NULL").all())
			break
		case "resolve":
			Store.Db.run("UPDATE reports SET resolved=unixepoch() WHERE id=?", [Revision(Name)])
			break
		case "build": {
			const Folder = resolve("dist")
			mkdirSync(Folder, { recursive: true })
			const { client: Client, registry: Index } = Store.Snapshot()
			for (const [File, Data] of [
				["rpm.luau", Client],
				["registry.json", Index],
			]) {
				const Target = join(Folder, File)
				writeFileSync(Target + ".tmp", Data)
				renameSync(Target + ".tmp", Target)
				console.log(Target)
			}
			break
		}
		default:
			throw new Problem(
				"Choose publish, alias, unalias, block, rollback, backup, reports, resolve or build.",
			)
	}
}

try {
	await Run()
} catch (Failure) {
	console.error(Failure instanceof Error ? Failure.message : "Command failed.")
	process.exitCode = 1
} finally {
	Store.Close()
}
