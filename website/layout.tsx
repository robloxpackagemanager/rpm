import { readFileSync } from "node:fs"
import { html, raw } from "hono/html"
import type { Child } from "hono/jsx"
import { AtRoot } from "../server/config"

export const Repository = "https://github.com/robloxpackagemanager/rpm"
export type Site = {
	origin: string
	demo: boolean
	readOnly: boolean
	publicOrigin?: string
	slug?: string
	login?: string
}

const Icons = new Map<string, string>()
export function Icon({ name: Name }: { name: string }) {
	if (!Icons.has(Name)) {
		const File = AtRoot(
			"node_modules",
			"@phosphor-icons",
			"core",
			"assets",
			"regular",
			Name + ".svg",
		)
		Icons.set(Name, readFileSync(File, "utf8"))
	}
	return (
		<span class="icon" aria-hidden="true">
			{raw(Icons.get(Name)!)}
		</span>
	)
}

export function Copy({
	text: Text,
	label: Label = "Copy import",
}: {
	text: string
	label?: string
}) {
	return (
		<button type="button" class="copy" data-copy={Text} aria-label={Label} title={Label}>
			<Icon name="copy" />
			<span class="copied">Copied</span>
		</button>
	)
}

export function Snippet({ code: Code }: { code: string }) {
	return (
		<div class="snippet">
			<pre>
				<code>{Code}</code>
			</pre>
			<Copy text={Code} label="Copy code" />
		</div>
	)
}

export function RenderPage(SiteInfo: Site, Title: string, Body: Child, Active = "") {
	const Nav = (Label: string, Path: string) => (
		<a href={Path} aria-current={Active === Path ? "page" : undefined}>
			{Label}
		</a>
	)
	return html`<!doctype html>${(
			<html lang="en">
				<head>
					<title>{Title} · rpm</title>
					<meta charset="utf-8" />
					<meta name="viewport" content="width=device-width, initial-scale=1" />
					<link rel="icon" href="/assets/favicon.png" />
					<link rel="stylesheet" href="/assets/site.css" />
					<script src="/assets/site.js?v=2" defer></script>
				</head>
				<body>
					<a class="skip" href="#main">
						Skip to content
					</a>
					<header>
						<div class="wrap nav">
							<a href="/" class="logo" aria-label="rpm home">
								<img src="/assets/rpm.svg" width="94" height="36" alt="rpm" />
							</a>
							<nav aria-label="Main">
								{Nav("Packages", "/")}
								{Nav("Docs", "/docs")}
								<a href={Repository} class="github">
									GitHub <Icon name="arrow-up-right" />
								</a>
							</nav>
							{SiteInfo.readOnly ? (
								<a class="button publish" href="/rpm.luau">
									<Icon name="code" /> Client<span> source</span>
								</a>
							) : (
								<a class="button publish" href="/publish">
									<Icon name="github-logo" /> Publish<span> package</span>
								</a>
							)}
						</div>
					</header>
					<main id="main" class="wrap">
						{Body}
					</main>
					<footer>
						<div class="wrap foot">
							<span>
								{SiteInfo.demo && !SiteInfo.publicOrigin ? "Local demo" : "rpm"} ·
								Luau package registry
							</span>
							<a href="/registry.json">Registry JSON</a>
							<a href={Repository}>
								<Icon name="github-logo" /> Source
							</a>
						</div>
					</footer>
					<span id="notice" role="status" class="sr-only"></span>
				</body>
			</html>
		)}`
}

export function ErrorPage(SiteInfo: Site, Message: string, Status: number) {
	return RenderPage(
		SiteInfo,
		"Request failed",
		<section class="article narrow">
			<p class="eyebrow">Error {Status}</p>
			<h1>{Message}</h1>
			<a class="line-link" href="/">
				<Icon name="arrow-left" /> Browse packages
			</a>
		</section>,
	)
}
