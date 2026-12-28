import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CreateApp, CreateReadOnlyApp } from "../server/app"
import { AtRoot, ReadSettings } from "../server/config"
import { Examples } from "../server/demo"
import { ReadLocal } from "../server/package"
import { Registry } from "../server/registry"

let Folder: string
let Store: Registry
let App: ReturnType<typeof CreateApp>["app"]
const Config = ReadSettings({}, true)
const Origin = Config.origin

beforeEach(async () => {
	Folder = mkdtempSync(join(tmpdir(), "rpm-app-"))
	Store = new Registry(Folder, Origin)
	await Examples(Store)
	App = CreateApp(Config, Store).app
})

afterEach(() => {
	Store.Close()
	rmSync(Folder, { recursive: true, force: true })
})

test("serves the same revision list as the built client", async () => {
	const Client = await App.request("/rpm.luau")
	expect(Client.status).toBe(200)
	expect(Client.headers.get("cache-control")).toContain("no-cache")
	const Body = await Client.text()
	expect(Body).not.toContain("@lune/")
	const Response = await App.request("/registry.json")
	const Data = (await Response.json()) as {
		aliases: Record<string, string>
		packages: Record<string, [number, string]>
	}
	expect(Data.aliases.signal).toBe("@local/signal")
	expect(Body).toContain(Data.packages["@local/signal"][1])
	const Same = await App.request("/rpm.luau", {
		headers: { "If-None-Match": Client.headers.get("etag")! },
	})
	expect(Same.status).toBe(304)

	const Source = await App.request("/packages/@local/concurrency/1")
	expect(Source.status).toBe(200)
	expect(Source.headers.get("content-type")).toContain("text/plain")
	expect(await Source.text()).toContain("coroutine.resume")
	expect((await App.request("/packages/@local/unknown/1")).status).toBe(404)
})

test("the read-only site never registers publishing, auth, reports or webhooks", async () => {
	const Reader = CreateReadOnlyApp("http://192.0.2.1", Store)
	const Before = Store.Snapshot()
	for (const Route of [
		"/publish",
		"/auth/github",
		"/auth/callback",
		"/auth/logout",
		"/report",
		"/api/github/webhook",
	]) {
		expect((await Reader.request(Route)).status, Route).toBe(404)
		for (const Method of ["POST", "PUT", "DELETE", "PATCH"]) {
			const Response = await Reader.request(Route, {
				method: Method,
				headers: { origin: Origin, "x-forwarded-host": "127.0.0.1" },
				body: new URLSearchParams({ repo: "owner/repo" }),
			})
			expect(Response.status, Method + " " + Route).toBe(405)
			expect(Response.headers.get("allow")).toBe("GET, HEAD")
		}
	}
	for (const Route of ["/", "/?q=none", "/docs", "/p/concurrency"]) {
		const Page = await Reader.request(Route)
		expect(Page.status).toBe(200)
		const Html = await Page.text()
		expect(Html).not.toContain("/publish")
		expect(Html).not.toContain('action="/report"')
		expect(Html).not.toContain("Local demo")
		expect(Html).not.toContain(Origin)
		expect(Html).not.toContain("loadstring(")
	}
	expect((await Reader.request("/rpm.luau", { method: "HEAD" })).status).toBe(200)
	expect((await Reader.request("/packages/@local/queue/1")).status).toBe(200)
	expect(await (await Reader.request("/api/search?q=queue")).json()).toHaveLength(1)
	expect(Store.Snapshot()).toEqual(Before)
	expect((await App.request("/publish")).status).toBe(200)
	const Shared = ReadSettings({ RPM_READONLY_ORIGIN: "http://192.0.2.1" }, true)
	const Form = await CreateApp(Shared, Store).app.request("/publish")
	expect(await Form.text()).toContain("Anyone can read the published source")
})

test("private and public clients share revisions and keep their own download URLs", async () => {
	const Address = "http://192.0.2.1"
	const Reader = CreateReadOnlyApp(Address, Store)
	const Private = Store.Snapshot()
	const Initial = await Reader.request("/rpm.luau", { headers: { host: "example.invalid" } })
	const Tag = Initial.headers.get("etag")!
	const Client = await Initial.text()
	expect(Client).toBe(Private.client.replace(Origin, Address))
	expect(Tag).not.toBe(Private.etag)
	expect(await (await Reader.request("/registry.json")).text()).toBe(Private.registry)
	const Conditional = { headers: { "if-none-match": Tag } }
	expect((await Reader.request("/rpm.luau", Conditional)).status).toBe(304)
	const Sample = ReadLocal(AtRoot("examples", "queue"))
	const New = await Store.Publish({ ...Sample, owner: "local", source: "return 42" })
	const Updated = await Reader.request("/rpm.luau", Conditional)
	expect(Updated.status).toBe(200)
	expect(Updated.headers.get("etag")).not.toBe(Tag)
	expect(await Updated.text()).toContain(New.digest)
	expect(await (await Reader.request("/packages/@local/queue/2")).text()).toBe("return 42")
	expect(await (await App.request("/rpm.luau")).text()).toContain(Origin)
	Store.Block(New.name, 2)
	expect((await Reader.request("/packages/@local/queue/2")).status).toBe(410)
	expect(await (await Reader.request("/rpm.luau")).text()).toBe(Client)
})

test("the second listener is opt-in and requires its own address and port", () => {
	expect(Config.readOnly).toBeNull()
	const Env = { RPM_READONLY_ORIGIN: "http://192.0.2.1" }
	expect(ReadSettings(Env, true).readOnly).toEqual({ origin: "http://192.0.2.1", port: 3475 })
	expect(() => ReadSettings({ ...Env, RPM_READONLY_PORT: "3473" })).toThrow("separate")
	expect(() => ReadSettings({ RPM_READONLY_ORIGIN: Origin })).toThrow("separate")
	expect(() => ReadSettings({ ...Env, RPM_READONLY_PORT: "0" })).toThrow("RPM_READONLY_PORT")
	for (const Url of ["https://user@host", "ftp://host", "http://host/path", "https://host?q=x"]) {
		expect(() => ReadSettings({ RPM_READONLY_ORIGIN: Url })).toThrow("RPM_READONLY_ORIGIN")
	}
})

test("the generated client uses the workspace cache with a local HTTP server", async () => {
	const Server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: App.fetch })
	const Origin = `http://127.0.0.1:${Server.port}`
	const Temporary = new Registry(join(Folder, "e2e"), Origin)
	try {
		await Examples(Temporary)
		const Sample = ReadLocal(AtRoot())
		await Temporary.Publish({ ...Sample, owner: "robloxpackagemanager" })
		await Temporary.Publish({
			owner: "local",
			manifest: { ...Sample.manifest, name: "globals" },
			source: `return game == nil and readfile == nil and writefile == nil and loadstring == nil
				and workspace == nil and Instance == nil and os.execute == nil
				and Vector3 == "Vector3" and type(task.wait) == "function"
				and type(os.clock()) == "number" and type(rpm.require) == "function"`,
		})
		Server.reload({ fetch: CreateApp({ ...Config, origin: Origin }, Temporary).app.fetch })
		const Child = Bun.spawn(["lune", "run", join(import.meta.dir, "lune.luau"), Origin], {
			cwd: Folder,
			stdout: "pipe",
			stderr: "pipe",
			timeout: 15000,
		})
		const [Exit, Stdout, Stderr] = await Promise.all([
			Child.exited,
			new Response(Child.stdout).text(),
			new Response(Child.stderr).text(),
		])
		expect({ exit: Exit, stderr: Stderr }).toEqual({ exit: 0, stderr: "" })
		expect(Stdout).toContain("workspace cache verified")
	} finally {
		await Server.stop(true)
		Temporary.Close()
	}
})

test("packages, search and reports work without granting anonymous production writes", async () => {
	const Body = new URLSearchParams({
		name: "example",
		description: "<img src=x>",
		source: "return 3",
	})
	const Request = { method: "POST", headers: { origin: Origin }, body: Body }
	const Production = CreateApp({ ...Config, demo: false }, Store).app
	expect((await Production.request("/publish", Request)).status).toBe(401)
	expect(
		(
			await App.request("/publish", {
				...Request,
				headers: { origin: "https://elsewhere.invalid" },
			})
		).status,
	).toBe(403)
	expect((await App.request("/publish", Request)).status).toBe(400)
	expect(Store.Find("@local/example")).toBeNull()
	const PublishPage = await App.request("/publish")
	expect(PublishPage.headers.get("referrer-policy")).toBe("same-origin")
	const Form = await PublishPage.text()
	expect(Form).toContain('name="repo"')
	expect(Form).not.toContain("<textarea")
	const Example = ReadLocal(AtRoot())
	await Store.Publish({
		...Example,
		owner: "local",
		manifest: { ...Example.manifest, name: "example", description: "<img src=x>" },
	})
	const Page = await App.request("/p/@local/example")
	expect(Page.status).toBe(200)
	expect(await Page.text()).toContain("&lt;img src=x&gt;")
	const Search = await App.request("/api/search?q=example")
	expect(await Search.json()).toHaveLength(1)
	const Report = await App.request("/report", {
		...Request,
		body: new URLSearchParams({
			name: "@local/example",
			revision: "1",
			reason: "broken sample",
		}),
	})
	expect(Report.status).toBe(303)
	expect(Store.Db.query("SELECT reason FROM reports").get()).toEqual({ reason: "broken sample" })
})

test("page source and script tags cannot leak into another package's page", async () => {
	for (const Route of [
		"/",
		"/docs",
		"/publish",
		"/p/queue",
		"/p/@local/queue",
		"/healthz",
		"/assets/rpm.svg",
		"/assets/conveyor.png",
		"/assets/mono.woff2",
	]) {
		const Response = await App.request(Route)
		expect(Response.status, Route).toBe(200)
		expect(Response.headers.get("content-security-policy")).toContain("default-src 'self'")
		await Response.arrayBuffer()
	}
	expect((await App.request("/assets/.env")).status).toBe(404)
	const Query = await App.request("/?q=%3Cscript%3E")
	expect(await Query.text()).not.toContain("<script>")
})
