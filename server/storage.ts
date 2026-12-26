import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"
import { digest, Problem, sourceLimit } from "./package"

const compile = promisify(execFile)

export class Storage {
  readonly objects: string

  constructor(directory: string) {
    this.objects = join(directory, "objects")
    mkdirSync(this.objects, { recursive: true })
  }

  read(hash: string) {
    const source = readFileSync(join(this.objects, hash), "utf8")
    if (digest(source) !== hash) throw new Problem("The stored module failed its checksum.", 503)
    return source
  }

  async save(source: string) {
    if (!source.trim() || source.includes("\0")) throw new Problem("Expected Luau source.")
    if (Buffer.byteLength(source) > sourceLimit) throw new Problem("The module exceeds 1 MiB.", 413)

    const hash = digest(source)
    const finalPath = join(this.objects, hash)
    if (existsSync(finalPath)) {
      this.read(hash)
      return hash
    }

    const temp = join(this.objects, `.${randomUUID()}.luau`)
    writeFileSync(temp, source, { flag: "wx", mode: 0o600 })
    try {
      // Compile the file without running publisher code or passing in server secrets.
      await compile("luau-compile", ["--null", temp], {
        timeout: 5000,
        maxBuffer: 32768,
        windowsHide: true,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      }).catch((error) => {
        if (error.code === "ENOENT") throw new Problem("Install luau-compile on the server.", 503)
        const location = error.stderr?.match(/\(\d+,\d+\)/)?.[0]
        throw new Problem(`Luau compilation failed${location ? " at " + location : ""}.`, 422)
      })
      renameSync(temp, finalPath)
      return hash
    } finally {
      rmSync(temp, { force: true })
    }
  }
}
