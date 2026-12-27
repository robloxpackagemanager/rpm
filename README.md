<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/square/rpm-square-white.svg">
    <img src="assets/branding/square/rpm-square.svg" alt="rpm" width="196">
  </picture>
</p>

# rpm

Load a Luau module by name. Package authors link a public GitHub repo and keep their existing build process. RPM reads two files from the same commit, `rpm.json` and the module it lists.

```luau
local rpm = loadstring(game:HttpGet("http://127.0.0.1:3473/rpm.luau"))()
local Concurrency = rpm.require("concurrency")
```

This example uses the local demo. If you host your own registry, use its address in the client URL.

## Try it locally

Install [Bun 1.5.0](https://github.com/oven-sh/bun/releases/tag/bun-v1.5.0) and put [`luau-compile`](https://github.com/luau-lang/luau/releases/tag/0.751) on your `PATH`. From the repo root, run

```sh
bun install --frozen-lockfile
bun run demo
```

Open [the directory](http://127.0.0.1:3473) to browse four examples. To try a GitHub import, open [Link a repository](http://127.0.0.1:3473/publish) and enter `robloxpackagemanager/rpm`. That imports [this repo’s sample](examples/greeting.luau).

```luau
local Greeting = rpm.require("@robloxpackagemanager/greeting")
print(Greeting("Ada"))
```

The demo reads public repos without credentials and stores its own copies in `data/demo`. Submit a repo again to pick up changes. Keep the demo on localhost.

## Publish your package

Add an [`rpm.json`](rpm.json) at the root of your default branch. Point `main` at the file you already ship.

```json
{
	"name": "greeting",
	"main": "examples/greeting.luau",
	"description": "Greet someone by name.",
	"version": "1.0.0"
}
```

- `name` starts with a lowercase letter. It can contain up to 48 lowercase letters, digits, hyphens and underscores.
- `main` is a relative path to a self-contained `.luau` or `.lua` file up to 1 MiB. If you build from several files, commit the output. RPM never clones the project or runs its build scripts.
- `description` and `version` are optional. Each change to the module or its published metadata gets a new revision.

On a [configured registry](docs/vps.md), sign in with GitHub and give the read-only GitHub App access to your repo. Enter its URL or `owner/repo`. The owner or an organization repo admin can link it. Push to the default branch to update it.

Anyone can use `rpm.require("@owner/greeting")` once it’s published. Registry maintainers can assign a short name such as `concurrency` to one package.

## Caching

[`client/source.luau`](client/source.luau) is the editable client. The server builds `/rpm.luau` with the current names, aliases, revisions and SHA-256 checksums. It serves each module separately.

The first import downloads a missing file and saves it under `rpm/<sha256>.luau` in the workspace. Later runs verify that file locally. A cache hit needs no network request after loading the client. Two imports of the same package in one run return the same value.

Reload the client to pick up new revisions. An unknown name triggers one lookup of `/registry.json` for newly published names. Existing revisions stay fixed for the session.

The client expects a Luau host with `game:HttpGet`, `HttpService:JSONDecode`, `crypt.hash` with SHA-256, `loadstring` and `setfenv`. Disk caching uses `isfolder`, `makefolder`, `isfile`, `readfile` and `writefile`. Packages get basic Luau libraries and must return a value. Review the module and its publisher before running it. A checksum can detect changed bytes, but it can’t tell you whether a module is safe.

## Run a registry

`bun run start` starts a separate registry in `data/registry` with GitHub publishing off until configured. `bun run build --demo` exports the demo client and index to `dist/rpm.luau` and `dist/registry.json`. The server rebuilds both automatically when the registry changes.

See [VPS setup and backups](docs/vps.md) and [contributing](CONTRIBUTING.md).

[MIT license](LICENSE)
