import { Icon, RenderPage, Snippet, type Site } from "./layout"

const Manifest = JSON.stringify(
	{
		name: "greeting",
		version: "1.0.0",
		description: "Greet someone by name.",
		main: "examples/greeting.luau",
	},
	null,
	"\t",
)
const Sample = `return function(Name)
	return "Hello, " .. Name
end`

function RepositoryForm({ Demo, Shared }: { Demo: boolean; Shared?: boolean }) {
	return (
		<form class="stack publish-form" method="post" action="/publish">
			<label for="repo">GitHub repository</label>
			<input
				id="repo"
				name="repo"
				maxlength={180}
				required
				placeholder="https://github.com/owner/repo"
				autocomplete="off"
				spellcheck={false}
			/>
			{Demo ? (
				<p>
					Try <code>robloxpackagemanager/rpm</code> for a sample. Import the repo again to
					pick up changes.
				</p>
			) : (
				<p>
					Push to the default branch to update the package. You can also submit the same
					repo again to sync it now.
				</p>
			)}
			<button class="button primary" type="submit">
				<Icon name="github-logo" />{" "}
				{Demo ? (Shared ? "Publish package" : "Import locally") : "Link repository"}
			</button>
		</form>
	)
}

export function PublishPage(SiteInfo: Site) {
	return RenderPage(
		SiteInfo,
		"Link a repository",
		<section class="article narrow">
			<h1>Link a repository</h1>
			<p class="lead">
				Keep your code on GitHub. Add <a href="/docs#publish">rpm.json</a> to the root of
				your public repo and set <code>main</code> to the Luau file you want to share.
			</p>
			{SiteInfo.publicOrigin && (
				<p>
					Anyone can read the published source and revision history in the{" "}
					<a href={SiteInfo.publicOrigin}>public directory</a>.
				</p>
			)}
			{SiteInfo.demo ? (
				<>
					{!SiteInfo.publicOrigin && (
						<p>
							Try it on this machine. This demo can read public repositories without
							signing in.
						</p>
					)}
					<RepositoryForm Demo={true} Shared={!!SiteInfo.publicOrigin} />
				</>
			) : !SiteInfo.slug ? (
				<p>
					The registry owner needs to set up the GitHub App before you can link a
					repository.
				</p>
			) : !SiteInfo.login ? (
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
							Install the GitHub App
						</a>{" "}
						and select the repo you want RPM to read.
					</p>
					<RepositoryForm Demo={false} />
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
			{SiteInfo.readOnly && SiteInfo.origin.startsWith("http:") ? (
				<>
					<p>
						This site uses plain HTTP. Someone on the network could change a download in
						transit. Use a trusted connection for the client and modules before running
						code.
					</p>
					<Snippet code={`local Concurrency = rpm.require("concurrency")`} />
				</>
			) : (
				<Snippet
					code={`local rpm = loadstring(game:HttpGet("${SiteInfo.origin}/rpm.luau"))()
local Concurrency = rpm.require("concurrency")`}
				/>
			)}
			<p>
				Short names are aliases set by the registry owner. A scoped name picks a specific
				publisher.
			</p>
			<Snippet
				code={`local Greeting = rpm.require("@robloxpackagemanager/greeting")\nprint(Greeting("Ada"))`}
			/>
			{SiteInfo.demo && (
				<p>
					To try the greeting example, <a href="/publish">import the RPM repo</a> first.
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
			<h2 id="publish">{SiteInfo.readOnly ? "Package format" : "Publish from GitHub"}</h2>
			<p>
				Put <code>rpm.json</code> in the repository root. Set <code>main</code> to an
				existing module or to the file your build produces. Commit that file to the default
				branch. The 1 MiB limit applies to this file. The rest of your repo can be any size.
			</p>
			<Snippet code={Manifest} />
			<h3>examples/greeting.luau</h3>
			<Snippet code={Sample} />
			<p>
				The module must return a value. It gets the basic Luau libraries, <code>task</code>,{" "}
				<code>os.clock</code> and Roblox value types such as <code>Vector3</code>. It has no{" "}
				<code>game</code>, filesystem or HTTP access, so pass in anything else it needs.
				Check the source for unsafe behavior before use.
			</p>
			<p>
				A module can call <code>rpm.require</code> to load other packages. Two packages
				can't require each other.
			</p>
			<p>
				The version label is optional. RPM assigns each published change a revision number.
				Earlier revisions keep their original contents.
			</p>
			{SiteInfo.readOnly ? (
				<p>Publishing is private on this registry.</p>
			) : (
				<a class="button" href="/publish">
					Publish a package <Icon name="arrow-right" />
				</a>
			)}
		</article>,
		"/docs",
	)
}
