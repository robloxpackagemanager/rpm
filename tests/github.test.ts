import { afterEach, beforeEach, expect, test } from "bun:test"
import { sign } from "@octokit/webhooks-methods"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Deliveries } from "../server/deliveries"
import { GitHub, parseRepo } from "../server/github"
import { Registry } from "../server/registry"

const config = {
  appId: "1",
  slug: "rpm-test",
  clientId: "local",
  clientSecret: "test",
  privateKey: "test",
  webhookSecret: "for-tests",
}
const viewer = { id: 25, login: "alice", token: "viewer" }
let registry: Registry
let github: GitHub
let queue: Deliveries
let directory: string
let ownerId = 25
let sha = "a".repeat(40)
let source = "return 1"
let isPrivate = false
let requests: string[] = []
let unavailable = false

async function request(input: string, init: RequestInit) {
  const url = new URL(input)
  requests.push(url.pathname)
  const headers = new Headers(init.headers)
  expect(url.hostname).toBe("api.github.com")
  expect(init.redirect).toBe("error")
  if (unavailable) return new Response(null, { status: 503 })
  if (url.pathname.endsWith("/installation")) {
    expect(headers.get("authorization")).toBe("Bearer app")
    return Response.json({ id: 60 })
  }
  if (url.pathname.endsWith("/alice/lib")) {
    return Response.json({
      id: 45,
      owner: { login: "Alice", id: ownerId, type: "User" },
      full_name: "alice/lib",
      private: isPrivate,
      visibility: "public",
      default_branch: "main",
      permissions: { admin: true },
    })
  }
  if (url.pathname.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha } })
  expect(url.searchParams.get("ref")).toBe(sha)
  if (url.pathname.endsWith("rpm.json"))
    return Response.json({ name: "lib", main: "src/main.luau" })
  if (url.pathname.endsWith("/src/main.luau")) return new Response(source)
  throw new Error("Unexpected GitHub request")
}

beforeEach(() => {
  requests = []
  ownerId = 25
  sha = "a".repeat(40)
  source = "return 1"
  isPrivate = false
  unavailable = false
  directory = mkdtempSync(join(tmpdir(), "rpm-github-"))
  registry = new Registry(directory, "https://rpm.test")
  github = new GitHub(config, registry, request, {
    app: async () => "app",
    installation: async (id, repo) => {
      expect([id, repo]).toEqual([60, 45])
      return "installation"
    },
  })
  queue = new Deliveries(registry, github)
})

afterEach(() => {
  registry.close()
  rmSync(directory, { recursive: true, force: true })
})

async function push(id: string, branch = "main", installation = 60) {
  const body = JSON.stringify({
    repository: { id: 45 },
    installation: { id: installation },
    ref: `refs/heads/${branch}`,
  })
  const headers = new Headers({
    "x-github-delivery": id,
    "x-github-event": "push",
    "x-hub-signature-256": await sign(config.webhookSecret, body),
  })
  return { headers, body }
}

test("repository URLs stay on GitHub and private or unrelated repositories are refused", async () => {
  for (const candidate of [
    "https://elsewhere.test/a/b",
    "alice/..",
    "a/b/c",
    "x/.",
    "a@b/c",
    "a/b?url=c",
    "a/%2e",
  ]) {
    expect(() => parseRepo(candidate)).toThrow()
  }
  expect(parseRepo("https://github.com/Alice/lib/")).toBe("alice/lib")
  isPrivate = true
  await expect(github.publish("alice/lib", viewer)).rejects.toThrow("public")
  isPrivate = false
  await expect(github.publish("alice/lib", { ...viewer, id: 4 })).rejects.toThrow("owner")
  expect(registry.search()).toHaveLength(0)
})

test("accepts a signed push only once and reads both files at the same commit", async () => {
  const release = await github.publish("alice/lib", viewer)
  expect(release.name).toBe("@alice/lib")
  expect(release.sha).toBe(sha)
  const initial = requests.length
  const { headers, body } = await push("first")
  await expect(queue.accept(headers, body + " ")).rejects.toThrow("signature")
  for (const ignored of [await push("other", "feature"), await push("wrong", "main", 1)]) {
    expect(await queue.accept(ignored.headers, ignored.body)).toBeFalse()
  }
  expect(await queue.accept(headers, body)).toBeTrue()
  expect(await queue.accept(headers, body)).toBeFalse()
  expect(requests).toHaveLength(initial)
  source = "return 2"
  sha = "b".repeat(40)
  await queue.drain()
  expect(registry.find(release.name)?.revision).toBe(2)
  expect(registry.source(release.name, 1)).toBe("return 1")
  expect(registry.source(release.name, 2)).toBe("return 2")
  await queue.drain()
  expect(requests).toHaveLength(2 * initial)
})

test("a transfer or revoked installation cannot publish an update", async () => {
  await github.publish("alice/lib", viewer)
  ownerId = 55
  await expect(github.update(45, 60)).rejects.toThrow("ownership")
  await expect(async () => github.update(45, 99)).rejects.toThrow("installation")
  expect(registry.history("@alice/lib")).toHaveLength(1)
})

test("failed deliveries can be retried without overwriting published content", async () => {
  await github.publish("alice/lib", viewer)
  const { headers, body } = await push("retry")
  await queue.accept(headers, body)
  unavailable = true
  await queue.drain()
  expect(registry.find("@alice/lib")?.revision).toBe(1)
  expect(registry.db.query("SELECT attempts,finished FROM deliveries").get()).toEqual({
    attempts: 1,
    finished: null,
  })
  unavailable = false
  source = "return 2"
  registry.db.run("UPDATE deliveries SET next_attempt=0")
  await queue.drain()
  expect(registry.find("@alice/lib")?.revision).toBe(2)
})
