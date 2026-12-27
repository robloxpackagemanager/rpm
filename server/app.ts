import { Hono, type Context } from "hono"
import { bodyLimit } from "hono/body-limit"
import { secureHeaders } from "hono/secure-headers"
import { Docs, PublishPage } from "../website/help"
import { ErrorPage } from "../website/layout"
import { PackagesPage, DetailsPage } from "../website/packages"
import { Asset } from "./assets"
import { BuildFromIndex, type Build } from "./build"
import type { Settings } from "./config"
import { Deliveries } from "./deliveries"
import { GitHub } from "./github"
import { Problem, SourceLimit } from "./package"
import type { Registry } from "./registry"
import { RepositoryReader } from "./repositories"
import { Sessions } from "./sessions"

const PageSize = 25
const TextField = (Value: unknown) => (typeof Value === "string" ? Value : "")

function PositiveNumber(Text: string) {
	if (!/^[1-9]\d*$/.test(Text) || !Number.isSafeInteger(Number(Text))) {
		throw new Problem("Expected a positive number.")
	}
	return Number(Text)
}

function RateLimit() {
	const Counts = new Map<string, number>()
	let Reset = 0
	return (Ctx: Context) => {
		const Now = Date.now()
		if (Now >= Reset) {
			Counts.clear()
			Reset = Now + 60000
		}
		const Key = Ctx.req.header("x-real-ip") || "local"
		const Count = Counts.get(Key) ?? 0
		if (Count >= 30 || Counts.size >= 10000)
			throw new Problem("Please wait a minute and try again.", 429)
		Counts.set(Key, Count + 1)
	}
}

type Publisher = { demo: boolean; slug?: string; auth: Sessions | null; publicOrigin?: string }

function Directory(Origin: string, Store: Registry, Publisher?: Publisher) {
	const App = new Hono()
	const Limit = RateLimit()
	const SiteInfo = (Ctx: Context) => ({
		origin: Origin,
		demo: Publisher?.demo ?? false,
		readOnly: !Publisher,
		publicOrigin: Publisher?.publicOrigin,
		slug: Publisher?.slug,
		login: Publisher?.auth?.Viewer(Ctx)?.login,
	})

	let PublicBuild: Build | undefined
	function Snapshot() {
		const Saved = Store.Snapshot()
		if (Origin === Store.Origin) return Saved
		if (PublicBuild?.registry !== Saved.registry) {
			PublicBuild = BuildFromIndex(Origin, JSON.parse(Saved.registry))
		}
		return PublicBuild
	}

	App.use(
		secureHeaders({
			contentSecurityPolicy: {
				defaultSrc: ["'self'"],
				baseUri: ["'none'"],
				objectSrc: ["'none'"],
				frameAncestors: ["'none'"],
				formAction: ["'self'"],
			},
			referrerPolicy: "same-origin",
			strictTransportSecurity: Origin.startsWith("https:"),
		}),
	)

	App.use(async (Ctx, Next) => {
		Ctx.header("Cache-Control", "no-store")
		if (!Publisher && Ctx.req.method !== "GET" && Ctx.req.method !== "HEAD") {
			return Ctx.text("Read-only registry.", 405, { Allow: "GET, HEAD" })
		}
		if (Ctx.req.method === "POST" && Ctx.req.path !== "/api/github/webhook") {
			if (Ctx.req.header("origin") !== Origin)
				throw new Problem("Submit this form from the registry.", 403)
			Limit(Ctx)
		}
		await Next()
	})

	App.onError((Failure, Ctx) => {
		const Issue =
			Failure instanceof Problem
				? Failure
				: new Problem("The registry couldn't finish this request.", 503)
		if (!(Failure instanceof Problem))
			console.error("Request failed", Ctx.req.method, Ctx.req.path, Failure.name)
		if (Ctx.req.path.startsWith("/api/") || Ctx.req.path.startsWith("/packages/")) {
			return Ctx.json({ error: Issue.message }, Issue.status)
		}
		return Ctx.html(ErrorPage(SiteInfo(Ctx), Issue.message, Issue.status), Issue.status)
	})

	App.notFound((Ctx) => Ctx.html(ErrorPage(SiteInfo(Ctx), "Page not found.", 404), 404))

	App.get("/healthz", (Ctx) => {
		Store.Db.query("SELECT 1").get()
		return Ctx.json({ ok: true })
	})
	App.get("/assets/:file", (Ctx) => Asset(Ctx.req.param("file")) ?? Ctx.notFound())

	for (const Endpoint of ["/rpm.luau", "/registry.json"]) {
		App.get(Endpoint, (Ctx) => {
			const { client: Client, registry: Index, etag: Etag } = Snapshot()
			const Headers = { "Cache-Control": "no-cache, must-revalidate", ETag: Etag }
			if (Ctx.req.header("if-none-match") === Etag) return Ctx.body(null, 304, Headers)
			if (Endpoint === "/rpm.luau") return Ctx.text(Client, 200, Headers)
			return Ctx.body(Index, 200, {
				...Headers,
				"Content-Type": "application/json; charset=utf-8",
			})
		})
	}

	App.get("/packages/:owner/:name/:revision", (Ctx) => {
		const { owner: Owner, name: Name, revision: Revision } = Ctx.req.param()
		const Key = `${Owner}/${Name}`
		const Row = Store.Revision(Key, PositiveNumber(Revision))
		const Source = Store.Storage.Read(Row.digest)
		return Ctx.text(Source, 200, {
			"Cache-Control": "public, max-age=300, must-revalidate",
			ETag: `"${Row.digest}"`,
		})
	})

	App.get("/api/search", (Ctx) => {
		const Term = (Ctx.req.query("q") ?? "").slice(0, 100)
		const Page = PositiveNumber(Ctx.req.query("page") ?? "1")
		if (Page > 100000) throw new Problem("Page number is too high.")
		return Ctx.json(Store.Search(Term, PageSize, (Page - 1) * PageSize))
	})

	App.get("/", (Ctx) => {
		const Term = (Ctx.req.query("q") ?? "").trim().slice(0, 100)
		const Page = PositiveNumber(Ctx.req.query("page") ?? "1") - 1
		if (Page >= 100000) throw new Problem("Page number is too high.")
		const Rows = Store.Search(Term, PageSize + 1, Page * PageSize)
		return Ctx.html(
			PackagesPage(
				SiteInfo(Ctx),
				Rows.slice(0, PageSize),
				Term,
				Page,
				Rows.length > PageSize,
			),
		)
	})

	App.get("/p/:owner/:name?", (Ctx) => {
		const { owner: Owner, name: Name } = Ctx.req.param()
		const Package = Store.Find(Name ? `${Owner}/${Name}` : Owner)
		if (!Package) throw new Problem("Package not found.", 404)
		const Revision = PositiveNumber(Ctx.req.query("revision") ?? String(Package.revision))
		const Selected = Store.Revision(Package.name, Revision)
		return Ctx.html(
			DetailsPage(
				SiteInfo(Ctx),
				Package,
				Store.History(Package.name),
				Selected,
				Store.Storage.Read(Selected.digest),
				Ctx.req.query("reported") === "yes",
			),
		)
	})

	App.get("/docs", (Ctx) => Ctx.html(Docs(SiteInfo(Ctx))))
	return { App, Limit, SiteInfo }
}

export function CreateReadOnlyApp(Origin: string, Store: Registry) {
	return Directory(Origin, Store).App
}

export function CreateApp(
	Config: Settings,
	Store: Registry,
	GitHubApp = Config.github ? new GitHub(Config.github, Store) : null,
	DemoReader = Config.demo ? new RepositoryReader(Store) : null,
) {
	const Auth = GitHubApp && new Sessions(GitHubApp, Config.origin)
	const Inbox = GitHubApp && new Deliveries(Store, GitHubApp)
	const { App, Limit, SiteInfo } = Directory(Config.origin, Store, {
		demo: Config.demo,
		slug: GitHubApp?.Config.slug,
		auth: Auth,
		publicOrigin: Config.readOnly?.origin,
	})

	App.get("/publish", (Ctx) => Ctx.html(PublishPage(SiteInfo(Ctx))))
	App.get("/auth/github", (Ctx) => {
		Limit(Ctx)
		if (!Auth) throw new Problem("GitHub sign-in is off.", 404)
		return Auth.Start(Ctx)
	})
	App.get("/auth/callback", (Ctx) => {
		if (!Auth) throw new Problem("GitHub sign-in is off.", 404)
		return Auth.Finish(Ctx)
	})
	App.post("/auth/logout", (Ctx) => Auth?.Logout(Ctx) ?? Ctx.notFound())

	App.post("/publish", bodyLimit({ maxSize: 4096 }), async (Ctx) => {
		const Body = await Ctx.req.parseBody()
		if (Config.demo && DemoReader) {
			const Result = await DemoReader.Import(TextField(Body.repo), { kind: "demo" })
			return Ctx.redirect("/p/" + Result.name, 303)
		}
		const User = Auth?.Viewer(Ctx)
		if (!GitHubApp || !User) throw new Problem("Sign in before publishing.", 401)
		const Result = await GitHubApp.Publish(TextField(Body.repo), User)
		return Ctx.redirect("/p/" + Result.name, 303)
	})

	App.post("/report", bodyLimit({ maxSize: 8192 }), async (Ctx) => {
		const Form = await Ctx.req.parseBody()
		const Name = TextField(Form.name)
		const Revision = PositiveNumber(TextField(Form.revision))
		Store.Report(Name, Revision, TextField(Form.reason))
		return Ctx.redirect(`/p/${Name}?revision=${Revision}&reported=yes`, 303)
	})

	App.post("/api/github/webhook", bodyLimit({ maxSize: 2 * SourceLimit }), async (Ctx) => {
		if (!Inbox) throw new Problem("GitHub sync is off.", 404)
		const Queued = await Inbox.Accept(Ctx.req.raw.headers, await Ctx.req.text())
		if (Queued)
			void Inbox.Drain().catch(() => console.error("Could not process queued deliveries."))
		return Ctx.json({ queued: Queued }, Queued ? 202 : 200)
	})

	return { app: App, deliveries: Inbox }
}
