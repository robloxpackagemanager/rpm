import { createHash, randomBytes } from "node:crypto"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import type { GitHub, Viewer } from "./github"
import { Problem } from "./package"

function nonce() {
  return randomBytes(32).toString("base64url")
}

type Expiring<T> = { value: T; expires: number }

class Tickets<T> {
  private values = new Map<string, Expiring<T>>()

  issue(value: T, seconds: number) {
    const now = Date.now()
    for (const [key, stored] of this.values) {
      if (stored.expires > now) break
      this.values.delete(key)
    }
    if (this.values.size >= 5000) throw new Problem("Too many sign-ins. Try again later.", 429)
    const key = nonce()
    this.values.set(key, { value, expires: now + seconds * 1000 })
    return key
  }

  get(key?: string) {
    if (!key) return
    const entry = this.values.get(key)
    if (entry && entry.expires > Date.now()) return entry.value
    this.values.delete(key)
  }

  remove(key?: string) {
    if (key) this.values.delete(key)
  }
}

export class Sessions {
  private readonly attempts = new Tickets<string>()
  private readonly users = new Tickets<Viewer>()

  constructor(
    private readonly github: GitHub,
    private readonly origin: string,
  ) {}

  private get callback() {
    return this.origin + "/auth/callback"
  }

  private cookie(c: Context, name: string, value: string, maxAge: number) {
    setCookie(c, name, value, {
      path: "/",
      secure: this.origin.startsWith("https:"),
      httpOnly: true,
      sameSite: "Lax",
      maxAge,
    })
  }

  start(c: Context) {
    const verifier = nonce()
    const state = this.attempts.issue(verifier, 600)
    this.cookie(c, "rpm_state", state, 600)
    const params = new URLSearchParams({
      client_id: this.github.config.clientId,
      redirect_uri: this.callback,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    })
    return c.redirect(`https://github.com/login/oauth/authorize?${params}`)
  }

  async finish(c: Context) {
    const state = getCookie(c, "rpm_state")
    const verifier = this.attempts.get(state)
    const code = c.req.query("code")
    if (!code || !verifier || state !== c.req.query("state"))
      throw new Problem("This sign-in expired. Start again.", 401)

    this.attempts.remove(state)
    deleteCookie(c, "rpm_state", { path: "/" })
    const user = await this.github.signIn(code, verifier, this.callback)
    this.users.remove(getCookie(c, "rpm_session"))
    this.cookie(c, "rpm_session", this.users.issue(user, 3600), 3600)
    return c.redirect("/publish", 303)
  }

  viewer(c: Context) {
    return this.users.get(getCookie(c, "rpm_session"))
  }

  logout(c: Context) {
    this.users.remove(getCookie(c, "rpm_session"))
    deleteCookie(c, "rpm_session", { path: "/" })
    return c.redirect("/", 303)
  }
}
