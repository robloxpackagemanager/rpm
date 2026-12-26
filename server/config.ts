import { readFileSync } from "node:fs"
import { resolve } from "node:path"

export const root = resolve(import.meta.dir, "..")
export const atRoot = (...parts: string[]) => resolve(root, ...parts)

export function settings(env: Record<string, string | undefined>, demo = false) {
  const port = Number(env.PORT || 3473)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Choose a valid PORT.")

  const url = new URL(env.RPM_ORIGIN || `http://127.0.0.1:${port}`)
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("Use HTTPS for the public registry.")
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("RPM_ORIGIN must contain just a protocol, hostname and optional port.")
  }
  if (demo && !local) throw new Error("Run the demo on localhost.")

  const {
    GITHUB_APP_ID,
    GITHUB_APP_SLUG,
    GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET,
    GITHUB_PRIVATE_KEY_FILE,
    GITHUB_WEBHOOK_SECRET,
  } = env
  const provided = [
    GITHUB_APP_ID,
    GITHUB_APP_SLUG,
    GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET,
    GITHUB_PRIVATE_KEY_FILE,
    GITHUB_WEBHOOK_SECRET,
  ].filter(Boolean)

  if (!demo && provided.length && provided.length !== 6) {
    throw new Error("Complete the GitHub App settings in .env or remove all six.")
  }

  const github =
    !demo && provided.length === 6
      ? {
          appId: GITHUB_APP_ID!,
          slug: GITHUB_APP_SLUG!,
          clientId: GITHUB_CLIENT_ID!,
          clientSecret: GITHUB_CLIENT_SECRET!,
          privateKey: readFileSync(GITHUB_PRIVATE_KEY_FILE!, "utf8"),
          webhookSecret: GITHUB_WEBHOOK_SECRET!,
        }
      : null

  return {
    port,
    origin: url.origin,
    demo,
    github,
    directory: demo ? atRoot("data", "demo") : resolve(env.RPM_DATA || atRoot("data", "registry")),
  }
}

export type Settings = ReturnType<typeof settings>
export type GitHubConfig = NonNullable<Settings["github"]>
