import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"
import { Digest, Problem, SourceLimit } from "./package"

const Compile = promisify(execFile)

export class Storage {
	readonly Objects: string

	constructor(Directory: string) {
		this.Objects = join(Directory, "objects")
		mkdirSync(this.Objects, { recursive: true })
	}

	Read(Hash: string) {
		if (!/^[a-f0-9]{64}$/.test(Hash)) throw new Problem("Invalid module checksum.", 503)
		const Source = readFileSync(join(this.Objects, Hash), "utf8")
		if (Digest(Source) !== Hash)
			throw new Problem("The stored module failed its checksum.", 503)
		return Source
	}

	async Save(Source: string) {
		if (!Source.trim() || Source.includes("\0")) throw new Problem("Expected Luau source.")
		if (Buffer.byteLength(Source) > SourceLimit)
			throw new Problem("The module exceeds 1 MiB.", 413)

		const Hash = Digest(Source)
		const FinalPath = join(this.Objects, Hash)
		if (existsSync(FinalPath)) {
			this.Read(Hash)
			return Hash
		}

		const Temp = join(this.Objects, `.${randomUUID()}.luau`)
		writeFileSync(Temp, Source, { flag: "wx", mode: 0o600 })
		try {
			// Compile the file without running publisher code or passing in server secrets.
			await Compile("luau-compile", ["--null", Temp], {
				timeout: 5000,
				maxBuffer: 32768,
				windowsHide: true,
				env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
			}).catch((Failure) => {
				if (Failure.code === "ENOENT")
					throw new Problem("Install luau-compile on the server.", 503)
				const Location = Failure.stderr?.match(/\(\d+,\d+\)/)?.[0]
				throw new Problem(
					`Luau compilation failed${Location ? " at " + Location : ""}.`,
					422,
				)
			})
			renameSync(Temp, FinalPath)
			return Hash
		} finally {
			rmSync(Temp, { force: true })
		}
	}
}
