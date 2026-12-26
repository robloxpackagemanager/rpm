import { createHash } from "node:crypto"
import { readFileSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, relative, resolve } from "node:path"

export const sourceLimit = 1024 * 1024
export const manifestLimit = 8192
export const scopePattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/
export const namePattern = /^[a-z][a-z0-9_-]{0,47}$/
export const repoPattern = /^[a-zA-Z0-9_.-]{1,100}$/

export class Problem extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 502 | 503 = 400,
  ) {
    super(message)
  }
}

export function digest(source: string) {
  return createHash("sha256").update(source).digest("hex")
}

export function packageName(owner: string, name: string) {
  if (!scopePattern.test(owner) || !namePattern.test(name)) {
    throw new Problem("Use a lowercase package name with letters, digits, underscores or hyphens.")
  }
  return `@${owner}/${name}`
}

export function parseManifest(body: string) {
  if (Buffer.byteLength(body) > manifestLimit) throw new Problem("rpm.json exceeds 8 KiB.", 413)
  let data
  try {
    data = JSON.parse(body)
  } catch {
    throw new Problem("Check the JSON in rpm.json.")
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Problem("rpm.json must contain an object.")
  }
  const { name, main, description = "", version } = data
  if (typeof name !== "string" || !namePattern.test(name)) {
    throw new Problem("Start the name with a lowercase letter. Use up to 48 characters.")
  }
  if (
    typeof main !== "string" ||
    main.length > 180 ||
    !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.lua[u]?$/.test(main)
  ) {
    throw new Problem("Set main to a relative path such as src/init.luau.")
  }
  if (
    typeof description !== "string" ||
    description.length > 180 ||
    /[\u0000-\u001f]/.test(description)
  ) {
    throw new Problem("Keep the description on one line, up to 180 characters.")
  }
  if (
    version !== undefined &&
    (typeof version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version))
  ) {
    throw new Problem("Use a version like 1.0.0 or omit it.")
  }
  if (
    data.dependencies != null &&
    (typeof data.dependencies !== "object" || Object.keys(data.dependencies).length)
  ) {
    throw new Problem("RPM accepts one self-contained module per package.")
  }
  return {
    name,
    main,
    description: description.trim(),
    version: typeof version === "string" ? version : null,
  }
}

export type Manifest = ReturnType<typeof parseManifest>

export function textFile(bytes: Uint8Array, limit: number) {
  if (bytes.length > limit) throw new Problem(`File exceeds ${limit} bytes.`, 413)
  let source
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new Problem("Use UTF-8 for package files.")
  }
  if (!source.trim() || source.includes("\0"))
    throw new Problem("The package file is empty or contains binary data.")
  return source
}

export function localFile(folder: string, name: string, limit: number) {
  const file = realpathSync(resolve(folder, name))
  const path = relative(realpathSync(folder), file)
  const info = statSync(file)
  if (isAbsolute(path) || path.startsWith("..") || !info.isFile() || info.size > limit) {
    throw new Problem(`Check the path and size of ${name}.`)
  }
  return textFile(readFileSync(file), limit)
}

export function readLocal(folder: string) {
  const manifest = parseManifest(localFile(folder, "rpm.json", manifestLimit))
  const source = localFile(folder, manifest.main, sourceLimit)
  return { manifest, source }
}
