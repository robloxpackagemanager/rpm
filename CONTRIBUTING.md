# Working on rpm

Install [Bun 1.5.0](https://github.com/oven-sh/bun/releases/tag/bun-v1.5.0), [Luau 0.751](https://github.com/luau-lang/luau/releases/tag/0.751) and [Lune 0.10.5](https://github.com/lune-org/lune/releases/tag/v0.10.5). Put `bun`, `luau`, `luau-compile`, `luau-analyze` and `lune` on your `PATH`. On Linux x86-64, `sh deploy/tools.sh .tools/bin --test` downloads the pinned binaries into `.tools/bin`.

```sh
bun install --frozen-lockfile
bun run demo
```

Edit [client/source.luau](client/source.luau) to change the client. Restart the demo after edits. [tests/lune.luau](tests/lune.luau) stands in for the workspace APIs during the HTTP test. The generated client has no Lune dependency.

## Style

Use PascalCase for local names and functions. Keep the spelling of public calls such as `rpm.require` and fields from external APIs. Indent with one tab per level, displayed at four columns. In Luau, iterate over tables directly.

```luau
for Name, Entry in Packages do
	print(Name, Entry[1])
end
```

Keep comments for decisions the code doesn’t explain. Use short, lowercase commit messages.

## Before opening a pull request

Run `bun run format` and `bun run check`. If you changed the client or registry format, also build and compile a copy.

```sh
bun run build --demo
luau-compile --null dist/rpm.luau
```

Use a temporary registry for tests. Keep GitHub credentials, private keys and local data out of commits.
