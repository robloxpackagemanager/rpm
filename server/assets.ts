import { AtRoot } from "./config"

const Branding = "assets/branding/square/"
const Fonts = "node_modules/@fontsource-variable/"

const Files: Record<string, string> = {
	"site.js": "website/assets/site.js",
	"site.css": "website/assets/site.css",
	"conveyor.png": "website/assets/conveyor.png",
	"packages.png": "website/assets/packages.png",
	"rpm.svg": Branding + "rpm-square.svg",
	"favicon.png": Branding + "rpm-square-favicon-32.png",
	"geist.woff2": Fonts + "geist/files/geist-latin-wght-normal.woff2",
	"mono.woff2": Fonts + "geist-mono/files/geist-mono-latin-wght-normal.woff2",
}

export function Asset(Name: string) {
	if (!Object.hasOwn(Files, Name)) return
	const File = Bun.file(AtRoot(Files[Name]))
	return new Response(File, {
		headers: {
			"Content-Type": File.type,
			"Cache-Control": "public, max-age=3600",
		},
	})
}
