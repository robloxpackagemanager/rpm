import { Icon, RenderPage, Snippet, type Site } from "./layout"

const Manifest = JSON.stringify(
	{
		name: "greeting",
		version: "1.0.0",
		description: "Greet someone by name.",
		main: "init.luau",
	},
	null,
	"\t",
)
const Sample = `return function(Name)
	return "Hello, " .. Name
end`

export function PublishPage(SiteInfo: Site) {
	return RenderPage(
		SiteInfo,
		"Publish a package",
		<section class="article narrow">
			<h1>Publish a package</h1>
			{SiteInfo.demo ? (
				<>
					<p class="lead">
						Try publishing on this machine. Demo packages use the <code>@local</code>{" "}
						scope.
					</p>
					<form class="stack publish-form" method="post" action="/publish">
						<label for="name">Package name</label>
						<input
							id="name"
							name="name"
							required
							maxlength={48}
							pattern="[a-z][a-z0-9_\-]*"
							value="greeting"
						/>
						<label for="description">Description</label>
						<input
							id="description"
							name="description"
							maxlength={180}
							value="Greet someone by name."
						/>
						<label for="source">Luau source</label>
						<textarea id="source" name="source" spellcheck={false} rows={7} required>
							{Sample}
						</textarea>
						<p>
							Reuse a name to publish a new revision. The server checks syntax without
							running the module.
						</p>
						<button class="button primary" type="submit">
							Publish locally
						</button>
					</form>
				</>
			) : !SiteInfo.slug ? (
				<>
					<p class="lead">GitHub publishing is off on this registry.</p>
					<p>
						To publish from the server, run this command from the rpm folder with a
						scope and a package directory.
					</p>
					<Snippet code="bun run registry publish local ./examples/concurrency" />
					<a class="line-link" href="/docs#publish">
						Package format <Icon name="arrow-right" />
					</a>
				</>
			) : (
				<>
					<p class="lead">
						Start with a public GitHub repository containing{" "}
						<a href="/docs#publish">rpm.json</a> and one Luau module.
					</p>
					{!SiteInfo.login ? (
						<a class="button" href="/auth/github">
							<Icon name="github-logo" /> Sign in with GitHub
						</a>
					) : (
						<>
							<div class="session">
								<span>
									Signed in as <strong>@{SiteInfo.login}</strong>
								</span>
								<form method="post" action="/auth/logout">
									<button class="link" type="submit">
										Sign out
									</button>
								</form>
							</div>
							<p>
								<a
									href={`https://github.com/apps/${SiteInfo.slug}/installations/new`}
									target="_blank"
									rel="noreferrer"
								>
									Connect your repository
								</a>{" "}
								to the GitHub App. Select the repositories you want RPM to read.
							</p>
							<form class="stack publish-form" method="post" action="/publish">
								<label for="repo">GitHub repository</label>
								<input
									id="repo"
									name="repo"
									maxlength={180}
									required
									placeholder="owner/repo"
								/>
								<p>
									RPM reads the default branch. Push a new commit to update your
									module, or submit the same repository to sync it again.
								</p>
								<button class="button primary" type="submit">
									Publish from GitHub
								</button>
							</form>
						</>
					)}
				</>
			)}
		</section>,
		"/publish",
	)
}

export function Docs(SiteInfo: Site) {
	return RenderPage(
		SiteInfo,
		"Using rpm",
		<article class="article narrow guide">
			<h1>Using rpm</h1>
			<p class="lead">
				The client includes the package list. It downloads modules as you need them.
			</p>
			<h2>Load a module</h2>
			<p>
				Read the <a href="/rpm.luau">client source</a> and the module before you run them.
				Use a Luau environment where you have permission to run scripts.
			</p>
			<Snippet
				code={`local rpm = loadstring(game:HttpGet("${SiteInfo.origin}/rpm.luau"))()
local Concurrency = rpm.require("concurrency")`}
			/>
			<p>
				Short names are aliases set by the registry owner. A scoped name picks a specific
				publisher.
			</p>
			<Snippet
				code={`local Greeting = rpm.require("@local/greeting")\nprint(Greeting("Ada"))`}
			/>
			{SiteInfo.demo && (
				<p>
					To try the greeting example, <a href="/publish">publish the sample</a> first.
				</p>
			)}
			<h2>What gets cached?</h2>
			<p>
				RPM saves the checked source in <code>rpm/</code> in the workspace. A repeat import
				returns the same value in memory. On a later run, RPM checks the local file before
				using it.
			</p>
			<p>
				Load a fresh client for updates. If the client can't find a name, it checks the
				registry once for packages added since startup.
			</p>
			<h2 id="publish">Publish from GitHub</h2>
			<p>
				Put <code>rpm.json</code> in the repository root. The entry file can be up to 1 MiB.
				It must return a value.
			</p>
			<Snippet code={Manifest} />
			<h3>init.luau</h3>
			<Snippet code={Sample} />
			<p>
				Each package is a single file. The module gets basic Luau libraries. It can't rely
				on global game services, the filesystem or other packages. Check the source for
				unsafe behavior before use.
			</p>
			<p>
				The version label is optional. RPM assigns each published change a revision number.
				Earlier revisions keep their original contents.
			</p>
			<a class="button" href="/publish">
				Publish a package <Icon name="arrow-right" />
			</a>
		</article>,
		"/docs",
	)
}
