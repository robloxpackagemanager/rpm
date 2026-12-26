import { mkdirSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { settings } from "./config"
import { Problem, readLocal } from "./package"
import { Registry } from "./registry"

const args = process.argv.slice(2).filter((arg) => arg !== "--demo")
const [command, name, value] = args
const config = settings(process.env, process.argv.includes("--demo"))
const registry = new Registry(config.directory, config.origin)

function revision(text: string) {
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Problem("Use a positive revision number.")
  }
  return Number(text)
}

async function run() {
  switch (command) {
    case "publish": {
      if (!name || !value) throw new Problem("Use publish <scope> <folder>.")
      const pkg = await registry.publish({ owner: name, ...readLocal(value) })
      console.log(`${pkg.name} revision ${pkg.revision}`)
      break
    }
    case "alias":
      registry.alias(name, value)
      break
    case "unalias":
      registry.unalias(name)
      break
    case "block":
      registry.block(name, value === undefined ? undefined : revision(value))
      break
    case "rollback":
      registry.rollback(name, revision(value))
      break
    case "reports":
      console.table(registry.db.query("SELECT * FROM reports WHERE resolved IS NULL").all())
      break
    case "resolve":
      registry.db.run("UPDATE reports SET resolved=unixepoch() WHERE id=?", [revision(name)])
      break
    case "build": {
      const folder = resolve("dist")
      mkdirSync(folder, { recursive: true })
      const { client, registry: index } = registry.snapshot()
      for (const [file, data] of [
        ["rpm.luau", client],
        ["registry.json", index],
      ]) {
        const target = join(folder, file)
        writeFileSync(target + ".tmp", data)
        renameSync(target + ".tmp", target)
        console.log(target)
      }
      break
    }
    default:
      throw new Problem(
        "Choose publish, alias, unalias, block, rollback, reports, resolve or build.",
      )
  }
}

try {
  await run()
} catch (error) {
  console.error(error instanceof Error ? error.message : "Command failed.")
  process.exitCode = 1
} finally {
  registry.close()
}
