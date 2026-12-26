import { Database } from "bun:sqlite"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { build, type Alias, type Build, type Entry } from "./build"
import { atRoot } from "./config"
import { namePattern, packageName, Problem, type Manifest } from "./package"
import { Storage } from "./storage"

export type Repository = {
  repo: string
  repo_id: number
  owner_id: number
  branch: string
  installation_id: number
}

export type Submission = {
  owner: string
  source: string
  manifest: Manifest
  repository?: Repository
  sha?: string
}

export type Revision = Entry & {
  description: string
  version: string | null
  bytes: number
  entry: string
  sha: string | null
  published_at: number
  blocked: number
}

export type Listing = Revision & { repo: string | null; alias: string | null }

const live = `
  SELECT r.*, p.repo, a.name AS alias FROM packages p
  JOIN revisions r ON p.name = r.name AND p.current = r.revision
  LEFT JOIN aliases a ON p.name = a.target
  WHERE p.blocked = 0 AND r.blocked = 0`

export class Registry {
  readonly db: Database
  readonly storage: Storage

  constructor(
    directory: string,
    readonly origin: string,
  ) {
    this.storage = new Storage(directory)
    this.db = new Database(join(directory, "registry.sqlite"), { create: true, strict: true })
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
    this.db.exec(readFileSync(atRoot("server", "schema.sql"), "utf8"))
    this.change(() => {})
  }

  private change<T>(apply: () => T) {
    // Readers see a new revision only after its matching client has been built.
    return this.db
      .transaction(() => {
        const result = apply()
        const entries = this.db
          .query<Entry, []>(`SELECT name,revision,digest FROM (${live}) ORDER BY name`)
          .all()
        const aliases = this.db
          .query<Alias, []>(
            `SELECT alias AS name, name AS target FROM (${live}) WHERE alias IS NOT NULL ORDER BY alias`,
          )
          .all()
        const { client, registry, etag } = build(this.origin, entries, aliases)
        this.db.run("INSERT OR REPLACE INTO builds VALUES (1,?,?,?)", [client, registry, etag])
        return result
      })
      .immediate()
  }

  snapshot() {
    return this.db.query<Build, []>("SELECT * FROM builds WHERE id = 1").get()!
  }

  async publish({ owner, manifest, source, repository, sha }: Submission) {
    const name = packageName(owner, manifest.name)
    const key = await this.storage.save(source)

    return this.change(() => {
      const id = repository?.repo_id ?? null
      const existing = this.db
        .query<
          {
            name: string
            repo_id: number | null
            owner_id: number | null
            blocked: number
            current: number | null
          },
          [string, number | null]
        >("SELECT * FROM packages WHERE name = ? OR repo_id = ?")
        .all(name, id)

      if (
        existing.some(
          (p) =>
            p.name !== name || p.repo_id !== id || p.owner_id !== (repository?.owner_id ?? null),
        )
      ) {
        throw new Problem("This name or repository already belongs to a different package.", 409)
      }
      if (existing[0]?.blocked) throw new Problem("This package is blocked.", 403)
      if (
        this.db
          .query("SELECT 1 FROM revisions WHERE name=? AND digest=? AND blocked=1")
          .get(name, key)
      ) {
        throw new Problem("This revision is blocked.", 403)
      }

      const current = this.find(name)
      if (
        current &&
        current.digest === key &&
        current.description === manifest.description &&
        current.entry === manifest.main &&
        current.version === manifest.version
      ) {
        return current
      }

      this.db.run(
        `INSERT INTO packages (name,owner_id,repo_id,repo,branch,installation_id)
        VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET
        repo=excluded.repo,branch=excluded.branch,installation_id=excluded.installation_id`,
        [
          name,
          repository?.owner_id ?? null,
          id,
          repository?.repo ?? null,
          repository?.branch ?? null,
          repository?.installation_id ?? null,
        ],
      )

      const { revision } = this.db
        .query<{ revision: number }, [string]>(
          "SELECT coalesce(max(revision),0)+1 AS revision FROM revisions WHERE name=?",
        )
        .get(name)!
      this.db.run(
        `INSERT INTO revisions (name,revision,digest,bytes,description,version,entry,sha)
        VALUES (?,?,?,?,?,?,?,?)`,
        [
          name,
          revision,
          key,
          Buffer.byteLength(source),
          manifest.description,
          manifest.version,
          manifest.main,
          sha ?? null,
        ],
      )
      this.db.run("UPDATE packages SET current=? WHERE name=?", [revision, name])
      return this.find(name)!
    })
  }

  search(term = "", limit = 60, offset = 0) {
    const q = term.trim().toLowerCase()
    return this.db
      .query<Listing, [string, string, string, number, number]>(
        `${live}
      AND (instr(p.name,?) OR instr(lower(r.description),?) OR instr(a.name,?))
      ORDER BY r.published_at DESC, p.name LIMIT ? OFFSET ?`,
      )
      .all(q, q, q, limit, offset)
  }

  find(name: string) {
    return this.db
      .query<Listing, [string, string]>(`${live} AND (p.name=? OR a.name=?)`)
      .get(name, name)
  }

  history(name: string) {
    return this.db
      .query<Revision, [string]>(
        "SELECT * FROM revisions WHERE name=? AND blocked=0 ORDER BY revision DESC",
      )
      .all(name)
  }

  revision(name: string, revision: number) {
    const row = this.db
      .query<Revision, [string, number]>(
        `SELECT r.* FROM revisions r
      JOIN packages p ON r.name=p.name WHERE p.name=? AND r.revision=? AND p.blocked=0`,
      )
      .get(name, revision)
    if (!row) throw new Problem("Package revision not found.", 404)
    if (row.blocked) throw new Problem("This revision has been withdrawn.", 410)
    return row
  }

  source(name: string, revision: number) {
    return this.storage.read(this.revision(name, revision).digest)
  }

  alias(short: string, target: string) {
    if (!namePattern.test(short)) throw new Problem("Choose a short lowercase name.")
    const pkg = this.find(target)
    if (!pkg || pkg.name !== target) throw new Problem("Use a published @owner/name.", 404)
    this.change(() => {
      this.db.run("DELETE FROM aliases WHERE target=? OR name=?", [target, short])
      this.db.run("INSERT INTO aliases VALUES (?,?)", [short, target])
    })
  }

  unalias(short: string) {
    this.change(() => this.db.run("DELETE FROM aliases WHERE name=?", [short]))
  }

  rollback(name: string, revision: number) {
    this.change(() => {
      this.source(name, revision)
      this.db.run("UPDATE packages SET current=? WHERE name=?", [revision, name])
    })
  }

  block(name: string, revision?: number) {
    this.change(() => {
      if (revision === undefined) {
        if (!this.db.run("UPDATE packages SET blocked=1 WHERE name=?", [name]).changes) {
          throw new Problem("Package not found.", 404)
        }
        return
      }
      const row = this.revision(name, revision)
      this.db.run("UPDATE revisions SET blocked=1 WHERE name=? AND digest=?", [name, row.digest])
      this.db.run(
        `UPDATE packages SET current=(
        SELECT max(revision) FROM revisions WHERE name=? AND blocked=0 AND revision < ?
      ) WHERE name=? AND current IN (SELECT revision FROM revisions WHERE name=? AND blocked=1)`,
        [name, revision, name, name],
      )
    })
  }

  repository(id: number) {
    return this.db
      .query<Repository & { name: string }, [number]>(
        "SELECT * FROM packages WHERE repo_id=? AND blocked=0",
      )
      .get(id)
  }

  report(name: string, revision: number, reason: string) {
    if (reason.trim().length < 5 || reason.length > 1000)
      throw new Problem("Describe the problem in 5 to 1,000 characters.")
    this.revision(name, revision)
    this.db.run("INSERT INTO reports (name,revision,reason) VALUES (?,?,?)", [
      name,
      revision,
      reason.trim(),
    ])
  }

  close() {
    this.db.close()
  }
}
