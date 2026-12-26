import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BuildClient } from "../server/build"
import { Examples } from "../server/demo"
import { Digest, ParseManifest, TextFile } from "../server/package"
import { Registry } from "../server/registry"

const Origin = "http://127.0.0.1:3473"
const Manifest = ParseManifest('{"name":"test","main":"init.luau","description":"hello"}')
const Name = "@alice/test"

let Directory: string
let Store: Registry

beforeEach(() => {
	Directory = mkdtempSync(join(tmpdir(), "rpm-registry-"))
	Store = new Registry(Directory, Origin)
})

afterEach(() => {
	Store.Close()
	rmSync(Directory, { recursive: true, force: true })
})

function Publish(Source: string) {
	return Store.Publish({ owner: "alice", manifest: Manifest, source: Source })
}

test("publishes once, keeps the previous source and rebuilds the short name", async () => {
	const First = await Publish("return 1")
	expect(First.revision).toBe(1)
	Store.Alias("test", Name)
	const Old = Store.Snapshot()
	expect(JSON.parse(Old.registry)).toEqual({
		packages: { [Name]: [1, Digest("return 1")] },
		aliases: { test: Name },
	})
	expect(Old.client).toContain('["test"] = "@alice/test"')
	expect((await Publish("return 1")).revision).toBe(1)
	expect((await Publish("return 2")).revision).toBe(2)
	expect(Store.Snapshot().etag).not.toBe(Old.etag)
	expect(Store.Source(Name, 1)).toBe("return 1")
	expect(Store.Find("test")?.revision).toBe(2)
	Store.Rollback(Name, 1)
	expect(Store.Snapshot().etag).toBe(Old.etag)
	expect((await Publish("return 3")).revision).toBe(3)
	Store.Unalias("test")
	expect(Store.Find("test")).toBeNull()
})

test("a syntax error or failed client build leaves the published revision alone", async () => {
	await Publish("return 1")
	const Snapshot = Store.Snapshot()
	await expect(Publish("return +")).rejects.toThrow("compilation failed")
	Store.Db.run(
		"CREATE TRIGGER reject_update BEFORE INSERT ON builds BEGIN SELECT RAISE(ABORT,'full'); END",
	)
	await expect(Publish("return 3")).rejects.toThrow()
	expect(Store.Snapshot()).toEqual(Snapshot)
	expect(Store.History(Name)).toHaveLength(1)
})

test("compilation doesn't run a module and the build contains no module code", async () => {
	const Source = 'error("do not run on the server")'
	const Row = await Publish(Source)
	expect(Store.Snapshot().client).not.toContain(Source)
	writeFileSync(join(Directory, "objects", Row.digest), "return 1")
	expect(() => Store.Source(Name, 1)).toThrow("checksum")
})

test("blocking a bad revision restores a working one and prevents a repeat publish", async () => {
	await Publish("return 1")
	await Publish("return 2")
	Store.Alias("test", Name)
	Store.Block(Name, 2)
	expect(Store.Find("test")?.revision).toBe(1)
	expect(() => Store.Source(Name, 2)).toThrow("withdrawn")
	await expect(Publish("return 2")).rejects.toThrow("blocked")
	Store.Block(Name)
	expect(Store.Find("test")).toBeNull()
	expect(() => Store.Source(Name, 1)).toThrow()
	await expect(Publish("return 3")).rejects.toThrow("blocked")
	expect(JSON.parse(Store.Snapshot().registry)).toEqual({ packages: {}, aliases: {} })
})

test("rejects unsafe names, paths and non-text files", () => {
	for (const Main of [
		"/a.lua",
		"..\\\\a.lua",
		"src/../a.lua",
		"http://bad/hello.lua",
		"CON:foo.lua",
		"folder/.env",
	]) {
		expect(() => ParseManifest(JSON.stringify({ name: "ok", main: Main }))).toThrow()
	}
	for (const Bad of ['"\\nreturn 2', "../bad", "A", "@a/b", ""]) {
		expect(() => ParseManifest(JSON.stringify({ name: Bad, main: "init.luau" }))).toThrow()
	}
	expect(() => BuildClient(Origin, [], [{ name: '"\\n', target: Name }])).toThrow()
	expect(() => TextFile(new Uint8Array([0xff]), 1)).toThrow()
	expect(() => TextFile(new Uint8Array(100), 12)).toThrow()
})

test("demo data is repeatable and survives reopening the database", async () => {
	await Examples(Store)
	const Snapshot = Store.Snapshot()
	Store.Close()
	Store = new Registry(Directory, Origin)
	await Examples(Store)
	expect(Store.Search("queue")).toHaveLength(1)
	expect(Store.Search()).toHaveLength(4)
	expect(Store.Snapshot()).toEqual(Snapshot)
})
