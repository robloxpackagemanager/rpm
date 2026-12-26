import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build } from "../server/build"
import { examples } from "../server/demo"
import { digest, parseManifest, textFile } from "../server/package"
import { Registry } from "../server/registry"

const origin = "http://127.0.0.1:3473"
const manifest = parseManifest('{"name":"test","main":"init.luau","description":"hello"}')
const name = "@alice/test"

let directory: string
let registry: Registry

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "rpm-registry-"))
  registry = new Registry(directory, origin)
})

afterEach(() => {
  registry.close()
  rmSync(directory, { recursive: true, force: true })
})

function publish(source: string) {
  return registry.publish({ owner: "alice", manifest, source })
}

test("publishes once, keeps the previous source and rebuilds the short name", async () => {
  const first = await publish("return 1")
  expect(first.revision).toBe(1)
  registry.alias("test", name)
  const old = registry.snapshot()
  expect(JSON.parse(old.registry)).toEqual({
    packages: { [name]: [1, digest("return 1")] },
    aliases: { test: name },
  })
  expect(old.client).toContain('["test"] = "@alice/test"')
  expect((await publish("return 1")).revision).toBe(1)
  expect((await publish("return 2")).revision).toBe(2)
  expect(registry.snapshot().etag).not.toBe(old.etag)
  expect(registry.source(name, 1)).toBe("return 1")
  expect(registry.find("test")?.revision).toBe(2)
  registry.rollback(name, 1)
  expect(registry.snapshot().etag).toBe(old.etag)
  expect((await publish("return 3")).revision).toBe(3)
  registry.unalias("test")
  expect(registry.find("test")).toBeNull()
})

test("a syntax error or failed client build leaves the published revision alone", async () => {
  await publish("return 1")
  const snapshot = registry.snapshot()
  await expect(publish("return +")).rejects.toThrow("compilation failed")
  registry.db.run(
    "CREATE TRIGGER reject_update BEFORE INSERT ON builds BEGIN SELECT RAISE(ABORT,'full'); END",
  )
  await expect(publish("return 3")).rejects.toThrow()
  expect(registry.snapshot()).toEqual(snapshot)
  expect(registry.history(name)).toHaveLength(1)
})

test("compilation doesn't run a module and the build contains no module code", async () => {
  const source = 'error("do not run on the server")'
  const row = await publish(source)
  expect(registry.snapshot().client).not.toContain(source)
  writeFileSync(join(directory, "objects", row.digest), "return 1")
  expect(() => registry.source(name, 1)).toThrow("checksum")
})

test("blocking a bad revision restores a working one and prevents a repeat publish", async () => {
  await publish("return 1")
  await publish("return 2")
  registry.alias("test", name)
  registry.block(name, 2)
  expect(registry.find("test")?.revision).toBe(1)
  expect(() => registry.source(name, 2)).toThrow("withdrawn")
  await expect(publish("return 2")).rejects.toThrow("blocked")
  registry.block(name)
  expect(registry.find("test")).toBeNull()
  expect(() => registry.source(name, 1)).toThrow()
  await expect(publish("return 3")).rejects.toThrow("blocked")
  expect(JSON.parse(registry.snapshot().registry)).toEqual({ packages: {}, aliases: {} })
})

test("rejects unsafe names, paths and non-text files", () => {
  for (const main of [
    "/a.lua",
    "..\\\\a.lua",
    "src/../a.lua",
    "http://bad/hello.lua",
    "CON:foo.lua",
    "folder/.env",
  ]) {
    expect(() => parseManifest(JSON.stringify({ name: "ok", main }))).toThrow()
  }
  for (const bad of ['"\\nreturn 2', "../bad", "A", "@a/b", ""]) {
    expect(() => parseManifest(JSON.stringify({ name: bad, main: "init.luau" }))).toThrow()
  }
  expect(() => build(origin, [], [{ name: '"\\n', target: name }])).toThrow()
  expect(() => textFile(new Uint8Array([0xff]), 1)).toThrow()
  expect(() => textFile(new Uint8Array(100), 12)).toThrow()
})

test("demo data is repeatable and survives reopening the database", async () => {
  await examples(registry)
  const snapshot = registry.snapshot()
  registry.close()
  registry = new Registry(directory, origin)
  await examples(registry)
  expect(registry.search("queue")).toHaveLength(1)
  expect(registry.search()).toHaveLength(4)
  expect(registry.snapshot()).toEqual(snapshot)
})
