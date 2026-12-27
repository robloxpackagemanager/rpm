import { CreateApp, CreateReadOnlyApp } from "./app"
import { ReadSettings } from "./config"
import { Examples } from "./demo"
import { Registry } from "./registry"

const Config = ReadSettings(process.env, process.argv.includes("--demo"))
const Store = new Registry(Config.directory, Config.origin)
if (Config.demo) await Examples(Store)

const { app: App, deliveries: Inbox } = CreateApp(Config, Store)
const Server = Bun.serve({
	hostname: "127.0.0.1",
	port: Config.port,
	fetch: App.fetch,
	maxRequestBodySize: 4 * 1024 * 1024,
	idleTimeout: 75,
})
console.log(`rpm${Config.demo ? " demo" : ""} is running at ${Config.origin}`)

const Reader =
	Config.readOnly &&
	Bun.serve({
		hostname: "127.0.0.1",
		port: Config.readOnly.port,
		fetch: CreateReadOnlyApp(Config.readOnly.origin, Store).fetch,
		maxRequestBodySize: 4096,
	})
if (Reader) console.log(`Read-only directory listening on ${Reader.url}`)

const Retry =
	Inbox &&
	setInterval(() => {
		void Inbox.Drain().catch(() => console.error("Could not check pending deliveries."))
	}, 15000)

async function Shutdown() {
	if (Retry) clearInterval(Retry)
	await Promise.all([Server.stop(), Reader?.stop()])
	Store.Close()
}

process.once("SIGINT", Shutdown)
process.once("SIGTERM", Shutdown)
