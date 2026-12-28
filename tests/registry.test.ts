import { afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Backup } from "../server/backup"
import { BuildClient } from "../server/build"
import { AtRoot, ReadSettings } from "../server/config"
import { Examples } from "../server/demo"
import { Digest, ParseManifest, ReadLocal, TextFile } from "../server/package"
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

test("withdrawing an older copy restores the last good revision before the current one", async () => {
	await Publish("return 1")
	await Publish("return 2")
	await Publish("return 1")
	Store.Block(Name, 1)
	expect(Store.Find(Name)?.revision).toBe(2)
	expect(() => Store.Source(Name, 3)).toThrow("withdrawn")
	expect(Store.History(Name)).toHaveLength(1)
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
	expect(Store.Search()).toHaveLength(7)
	expect(Store.Snapshot()).toEqual(Snapshot)
})

test("the demo publishes new example versions without undoing a rollback or a block", async () => {
	const Old = ReadLocal(AtRoot("examples", "signal"))
	Old.manifest.version = "1.0.0"
	await Store.Publish({ ...Old, owner: "local", source: "return 1" })
	Store.Alias("events", "@local/signal")
	await Examples(Store)
	expect(Store.Find("events")).toMatchObject({ revision: 2, version: "2.0.0" })
	Store.Rollback("@local/signal", 1)
	await Examples(Store)
	expect(Store.Find("events")?.revision).toBe(1)
	Store.Block("@local/signal")
	await Examples(Store)
	expect(Store.Find("@local/signal")).toBeNull()
})

test("backups restore the published client, older files and reports while the registry is open", async () => {
	await Publish("return 1")
	await Publish("return 2")
	Store.Report(Name, 2, "wrong value")
	Store.Alias("test", Name)
	const Before = Store.Snapshot()
	const Copy = join(Directory, "copy")
	Backup(Store, Copy)
	expect(() => Backup(Store, Copy)).toThrow()
	await Publish("return 3")
	const Restored = new Registry(Copy, Origin)
	try {
		expect(Restored.Snapshot()).toEqual(Before)
		expect(Restored.Source(Name, 1)).toBe("return 1")
		expect(Restored.Source(Name, 2)).toBe("return 2")
		expect(Restored.Find("test")?.revision).toBe(2)
		expect(Restored.Db.query("SELECT reason FROM reports").get()).toEqual({
			reason: "wrong value",
		})
		expect(Restored.Db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" })
	} finally {
		Restored.Close()
	}
})

test("a backup with a corrupt object is never marked complete", async () => {
	const Release = await Publish("return 1")
	writeFileSync(join(Directory, "objects", Release.digest), "return 0")
	const Copy = join(Directory, "copy")
	expect(() => Backup(Store, Copy)).toThrow("checksum")
	expect(existsSync(join(Copy, "registry.sqlite"))).toBeFalse()
})

test("the demo stays on loopback with its own data and no GitHub App credentials", () => {
	expect(() => ReadSettings({ RPM_ORIGIN: "https://rpm.test" }, true)).toThrow("localhost")
	expect(() => ReadSettings({ RPM_ORIGIN: "http://rpm.test" })).toThrow("HTTPS")
	expect(() => ReadSettings({ RPM_DATA: AtRoot("data", "demo") })).toThrow("separate")
	expect(() => ReadSettings({ GITHUB_APP_ID: "1" })).toThrow("all six")
	const Demo = ReadSettings({ RPM_DATA: Directory, GITHUB_APP_ID: "1" }, true)
	expect(Demo.directory).toBe(AtRoot("data", "demo"))
	expect(Demo.github).toBeNull()
})
