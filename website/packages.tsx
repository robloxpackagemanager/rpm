import type { Listing, Revision } from "../server/registry"
import { Copy, Icon, RenderPage, Snippet, type Site } from "./layout"

const SampleIcons: Record<string, string> = {
	"@local/concurrency": "stack",
	"@local/signal": "broadcast",
	"@local/memo": "brackets-curly",
	"@local/queue": "queue",
	"@local/class": "tree-structure",
	"@local/cleanup": "broom",
	"@local/job": "list-checks",
}

function Published(Timestamp: number) {
	const DateValue = new Date(Timestamp * 1000)
	return (
		<time datetime={DateValue.toISOString()}>
			{DateValue.toLocaleDateString("en-US", {
				month: "short",
				day: "numeric",
				year: "numeric",
				timeZone: "UTC",
			})}
		</time>
	)
}

function ImportCode(Package: Listing) {
	return `rpm.require("${Package.alias || Package.name}")`
}

export function PackagesPage(
	SiteInfo: Site,
	Rows: Listing[],
	Query: string,
	Index: number,
	HasMore: boolean,
) {
	function Link(Count: number) {
		const Params = new URLSearchParams()
		if (Query) Params.set("q", Query)
		if (Count) Params.set("page", String(Count + 1))
		return Params.size ? "/?" + Params : "/"
	}

	return RenderPage(
		SiteInfo,
		"Luau packages",
		<>
			<section class="hero">
				<div class="hero-content">
					<h1>Luau packages</h1>
					<p>Find a module, read its source, and load it by name.</p>
					<form action="/" method="get" role="search" class="search">
						<label for="q" class="sr-only">
							Search packages
						</label>
						<Icon name="magnifying-glass" />
						<input
							id="q"
							type="search"
							name="q"
							value={Query}
							placeholder="Name or @owner"
							maxlength={100}
							autocomplete="off"
						/>
						<kbd aria-hidden="true">/</kbd>
						<button class="button primary" type="submit">
							Search
						</button>
					</form>
				</div>
				<img
					class="packages-art"
					src="/assets/conveyor.png"
					width="360"
					height="240"
					alt=""
				/>
			</section>
			<section class="listing" aria-labelledby="list">
				<div class="list-title">
					<h2 id="list">{Query ? `Results for “${Query}”` : "Recent packages"}</h2>
					{Query ? (
						<a class="line-link" href="/">
							Clear search <Icon name="x" />
						</a>
					) : SiteInfo.demo ? (
						<span class="label">
							{SiteInfo.publicOrigin ? "Private publishing" : "Local demo"}
						</span>
					) : (
						<a class="line-link" href="/docs">
							Using rpm <Icon name="arrow-right" />
						</a>
					)}
				</div>

				{Rows.map((Package) => (
					<article class="package">
						<div class="stamp">
							<Icon name={SampleIcons[Package.name] ?? "package"} />
						</div>
						<div class="package-copy">
							<div class="pkg-line">
								<h3>
									<a class="package-title" href={"/p/" + Package.name}>
										{Package.alias || Package.name}
									</a>
								</h3>
								<span class="version">
									{Package.version
										? `v${Package.version}`
										: `r${Package.revision}`}
								</span>
							</div>
							<p>{Package.description || "No description provided."}</p>
							<div class="meta">
								{Package.alias && (
									<>
										<span>{Package.name}</span>
										<span>·</span>
									</>
								)}
								{Published(Package.published_at)}
							</div>
						</div>
						<div class="quick">
							<code>{ImportCode(Package)}</code>
							<Copy text={ImportCode(Package)} />
						</div>
						<Icon name="caret-right" />
					</article>
				))}
				{!Rows.length && (
					<div class="empty">
						<Icon name="package" />
						<h3>{Query ? "No matching packages" : "The registry is empty"}</h3>
						<p>
							{Query
								? "Try a shorter name or search by owner."
								: SiteInfo.readOnly
									? "Check back after the first package is published."
									: "Publish a module to make it available here."}
						</p>
						{(Query || !SiteInfo.readOnly) && (
							<a class="line-link" href={Query ? "/" : "/publish"}>
								{Query ? "All packages" : "Publish a package"}{" "}
								<Icon name="arrow-right" />
							</a>
						)}
					</div>
				)}
				{(Index > 0 || HasMore) && (
					<div class="pager">
						{Index > 0 ? <a href={Link(Index - 1)}>Previous page</a> : <span />}
						{HasMore && <a href={Link(Index + 1)}>Next page</a>}
					</div>
				)}
			</section>
		</>,
		"/",
	)
}

export function DetailsPage(
	SiteInfo: Site,
	Package: Listing,
	History: Revision[],
	Selected: Revision,
	Source: string,
	Reported: boolean,
) {
	const Path = "/p/" + Package.name
	const Current = Selected.revision === Package.revision
	const Url = `/packages/${Package.name}/${Selected.revision}`
	return RenderPage(
		SiteInfo,
		Package.name,
		<section class="article">
			<a class="line-link back" href="/">
				<Icon name="arrow-left" /> Packages
			</a>
			<div class="details">
				<div class="module">
					<h1>{Package.alias || Package.name}</h1>
					{Package.alias && <div class="scope">{Package.name}</div>}
					<p class="lead">{Selected.description}</p>
					{Current ? (
						<Snippet code={ImportCode(Package)} />
					) : (
						<p class="note">
							You’re reading revision {Selected.revision}. A fresh client loads
							revision {Package.revision}.
						</p>
					)}
					<div class="source-head">
						<h2>{Selected.entry}</h2>
						<a class="line-link" href={Url}>
							Raw file <Icon name="arrow-up-right" />
						</a>
					</div>
					<pre class="source" tabindex={0}>
						<code>{Source}</code>
					</pre>
				</div>
				<aside>
					<h2>Revision {Selected.revision}</h2>
					<dl>
						{Selected.version && (
							<>
								<dt>Version</dt>
								<dd>{Selected.version}</dd>
							</>
						)}
						<dt>Published</dt>
						<dd>{Published(Selected.published_at)}</dd>
						<dt>Size</dt>
						<dd>{Selected.bytes.toLocaleString("en-US")} bytes</dd>
						<dt>SHA-256</dt>
						<dd class="hash">{Selected.digest}</dd>
					</dl>
					{Package.repo && Selected.sha && (
						<a
							class="line-link"
							href={`https://github.com/${Package.repo}/tree/${Selected.sha}`}
						>
							View commit <Icon name="arrow-up-right" />
						</a>
					)}
					<h2>History</h2>
					<ul class="revisions">
						{History.map((Row) => (
							<li>
								<a
									href={Path + "?revision=" + Row.revision}
									aria-current={
										Row.revision === Selected.revision ? "page" : undefined
									}
								>
									r{Row.revision}{" "}
									{Row.revision === Package.revision ? "· current" : ""}{" "}
									<span>{Published(Row.published_at)}</span>
								</a>
							</li>
						))}
					</ul>
					{SiteInfo.readOnly ? null : Reported ? (
						<p role="status">Report received.</p>
					) : (
						<details>
							<summary>Report this revision</summary>
							<form action="/report" method="post" class="stack">
								<input type="hidden" name="name" value={Package.name} />
								<input type="hidden" name="revision" value={Selected.revision} />
								<label for="reason">What went wrong?</label>
								<textarea
									id="reason"
									name="reason"
									required
									minlength={5}
									maxlength={1000}
									rows={4}
								/>
								<button class="button" type="submit">
									Send report
								</button>
							</form>
						</details>
					)}
				</aside>
			</div>
		</section>,
	)
}
