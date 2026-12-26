import { afterEach, beforeEach, expect, test } from "bun:test"
import { sign } from "@octokit/webhooks-methods"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Deliveries } from "../server/deliveries"
import { GitHub, ParseRepo } from "../server/github"
import { Registry } from "../server/registry"

const Config = {
	appId: "1",
	slug: "rpm-test",
	clientId: "local",
	clientSecret: "test",
	privateKey: "test",
	webhookSecret: "for-tests",
}
const Viewer = { id: 25, login: "alice", token: "viewer" }
let Store: Registry
let GitHubApp: GitHub
let Queue: Deliveries
let Directory: string
let OwnerId = 25
let Sha = "a".repeat(40)
let Source = "return 1"
let IsPrivate = false
let Requests: string[] = []
let Unavailable = false

async function Request(Input: string, Init: RequestInit) {
	const Url = new URL(Input)
	Requests.push(Url.pathname)
	const RequestHeaders = new Headers(Init.headers)
	expect(Url.hostname).toBe("api.github.com")
	expect(Init.redirect).toBe("error")
	if (Unavailable) return new Response(null, { status: 503 })
	if (Url.pathname.endsWith("/installation")) {
		expect(RequestHeaders.get("authorization")).toBe("Bearer app")
		return Response.json({ id: 60 })
	}
	if (Url.pathname.endsWith("/alice/lib")) {
		return Response.json({
			id: 45,
			owner: { login: "Alice", id: OwnerId, type: "User" },
			full_name: "alice/lib",
			private: IsPrivate,
			visibility: "public",
			default_branch: "main",
			permissions: { admin: true },
		})
	}
	if (Url.pathname.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha: Sha } })
	expect(Url.searchParams.get("ref")).toBe(Sha)
	if (Url.pathname.endsWith("rpm.json"))
		return Response.json({ name: "lib", main: "src/main.luau" })
	if (Url.pathname.endsWith("/src/main.luau")) return new Response(Source)
	throw new Error("Unexpected GitHub request")
}

beforeEach(() => {
	Requests = []
	OwnerId = 25
	Sha = "a".repeat(40)
	Source = "return 1"
	IsPrivate = false
	Unavailable = false
	Directory = mkdtempSync(join(tmpdir(), "rpm-github-"))
	Store = new Registry(Directory, "https://rpm.test")
	GitHubApp = new GitHub(Config, Store, Request, {
		app: async () => "app",
		installation: async (Id, Repo) => {
			expect([Id, Repo]).toEqual([60, 45])
			return "installation"
		},
	})
	Queue = new Deliveries(Store, GitHubApp)
})

afterEach(() => {
	Store.Close()
	rmSync(Directory, { recursive: true, force: true })
})

async function Push(Id: string, Branch = "main", Installation = 60) {
	const Body = JSON.stringify({
		repository: { id: 45 },
		installation: { id: Installation },
		ref: `refs/heads/${Branch}`,
	})
	const RequestHeaders = new Headers({
		"x-github-delivery": Id,
		"x-github-event": "push",
		"x-hub-signature-256": await sign(Config.webhookSecret, Body),
	})
	return { headers: RequestHeaders, body: Body }
}

test("repository URLs stay on GitHub and private or unrelated repositories are refused", async () => {
	for (const Candidate of [
		"https://elsewhere.test/a/b",
		"alice/..",
		"a/b/c",
		"x/.",
		"a@b/c",
		"a/b?url=c",
		"a/%2e",
	]) {
		expect(() => ParseRepo(Candidate)).toThrow()
	}
	expect(ParseRepo("https://github.com/Alice/lib/")).toBe("alice/lib")
	IsPrivate = true
	await expect(GitHubApp.Publish("alice/lib", Viewer)).rejects.toThrow("public")
	IsPrivate = false
	await expect(GitHubApp.Publish("alice/lib", { ...Viewer, id: 4 })).rejects.toThrow("owner")
	expect(Store.Search()).toHaveLength(0)
})

test("accepts a signed push only once and reads both files at the same commit", async () => {
	const Release = await GitHubApp.Publish("alice/lib", Viewer)
	expect(Release.name).toBe("@alice/lib")
	expect(Release.sha).toBe(Sha)
	const Initial = Requests.length
	const { headers: RequestHeaders, body: Body } = await Push("first")
	await expect(Queue.Accept(RequestHeaders, Body + " ")).rejects.toThrow("signature")
	for (const Ignored of [await Push("other", "feature"), await Push("wrong", "main", 1)]) {
		expect(await Queue.Accept(Ignored.headers, Ignored.body)).toBeFalse()
	}
	expect(await Queue.Accept(RequestHeaders, Body)).toBeTrue()
	expect(await Queue.Accept(RequestHeaders, Body)).toBeFalse()
	expect(Requests).toHaveLength(Initial)
	Source = "return 2"
	Sha = "b".repeat(40)
	await Queue.Drain()
	expect(Store.Find(Release.name)?.revision).toBe(2)
	expect(Store.Source(Release.name, 1)).toBe("return 1")
	expect(Store.Source(Release.name, 2)).toBe("return 2")
	await Queue.Drain()
	expect(Requests).toHaveLength(2 * Initial)
})

test("a transfer or revoked installation cannot publish an update", async () => {
	await GitHubApp.Publish("alice/lib", Viewer)
	OwnerId = 55
	await expect(GitHubApp.Update(45, 60)).rejects.toThrow("ownership")
	await expect(async () => GitHubApp.Update(45, 99)).rejects.toThrow("installation")
	expect(Store.History("@alice/lib")).toHaveLength(1)
})

test("failed deliveries can be retried without overwriting published content", async () => {
	await GitHubApp.Publish("alice/lib", Viewer)
	const { headers: RequestHeaders, body: Body } = await Push("retry")
	await Queue.Accept(RequestHeaders, Body)
	Unavailable = true
	await Queue.Drain()
	expect(Store.Find("@alice/lib")?.revision).toBe(1)
	expect(Store.Db.query("SELECT attempts,finished FROM deliveries").get()).toEqual({
		attempts: 1,
		finished: null,
	})
	Unavailable = false
	Source = "return 2"
	Store.Db.run("UPDATE deliveries SET next_attempt=0")
	await Queue.Drain()
	expect(Store.Find("@alice/lib")?.revision).toBe(2)
})
