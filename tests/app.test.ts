import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CreateApp } from "../server/app"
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
			source: "return game == nil and readfile == nil and writefile == nil and loadstring == nil",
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
