import { createHash, randomBytes } from "node:crypto"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import type { GitHub, Viewer } from "./github"
import { Problem } from "./package"

function Nonce() {
	return randomBytes(32).toString("base64url")
}

type Expiring<T> = { value: T; expires: number }

class Tickets<T> {
	private Values = new Map<string, Expiring<T>>()

	Issue(Value: T, Seconds: number) {
		const Now = Date.now()
		for (const [Key, Stored] of this.Values) {
			if (Stored.expires > Now) break
			this.Values.delete(Key)
		}
		if (this.Values.size >= 5000) throw new Problem("Too many sign-ins. Try again later.", 429)
		const Key = Nonce()
		this.Values.set(Key, { value: Value, expires: Now + Seconds * 1000 })
		return Key
	}

	Get(Key?: string) {
		if (!Key) return
		const Entry = this.Values.get(Key)
		if (Entry && Entry.expires > Date.now()) return Entry.value
		this.Values.delete(Key)
	}

	Remove(Key?: string) {
		if (Key) this.Values.delete(Key)
	}
}

export class Sessions {
	private readonly Attempts = new Tickets<string>()
	private readonly Users = new Tickets<Viewer>()

	constructor(
		private readonly GitHubApp: GitHub,
		private readonly Origin: string,
	) {}

	private get Callback() {
		return this.Origin + "/auth/callback"
	}

	private Cookie(Ctx: Context, Name: string, Value: string, MaxAge: number) {
		setCookie(Ctx, Name, Value, {
			path: "/",
			secure: this.Origin.startsWith("https:"),
			httpOnly: true,
			sameSite: "Lax",
			maxAge: MaxAge,
		})
	}

	Start(Ctx: Context) {
		const Verifier = Nonce()
		const State = this.Attempts.Issue(Verifier, 600)
		this.Cookie(Ctx, "rpm_state", State, 600)
		const Params = new URLSearchParams({
			client_id: this.GitHubApp.Config.clientId,
			redirect_uri: this.Callback,
			state: State,
			code_challenge: createHash("sha256").update(Verifier).digest("base64url"),
			code_challenge_method: "S256",
		})
		return Ctx.redirect(`https://github.com/login/oauth/authorize?${Params}`)
	}

	async Finish(Ctx: Context) {
		const State = getCookie(Ctx, "rpm_state")
		const Verifier = this.Attempts.Get(State)
		const Code = Ctx.req.query("code")
		if (!Code || !Verifier || State !== Ctx.req.query("state"))
			throw new Problem("This sign-in expired. Start again.", 401)

		this.Attempts.Remove(State)
		deleteCookie(Ctx, "rpm_state", { path: "/" })
		const User = await this.GitHubApp.SignIn(Code, Verifier, this.Callback)
		this.Users.Remove(getCookie(Ctx, "rpm_session"))
		this.Cookie(Ctx, "rpm_session", this.Users.Issue(User, 3600), 3600)
		return Ctx.redirect("/publish", 303)
	}

	Viewer(Ctx: Context) {
		return this.Users.Get(getCookie(Ctx, "rpm_session"))
	}

	Logout(Ctx: Context) {
		this.Users.Remove(getCookie(Ctx, "rpm_session"))
		deleteCookie(Ctx, "rpm_session", { path: "/" })
		return Ctx.redirect("/", 303)
	}
}
