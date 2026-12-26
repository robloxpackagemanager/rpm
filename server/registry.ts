import { Database } from "bun:sqlite"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BuildClient, type Alias, type Build, type Entry } from "./build"
import { AtRoot } from "./config"
import { NamePattern, PackageName, Problem, type Manifest } from "./package"
import { Storage } from "./storage"

export type Repository = {
	repo: string
	repo_id: number
	owner_id: number
	branch: string
	installation_id: number | null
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

const LivePackages = `
	SELECT r.*, p.repo, a.name AS alias FROM packages p
	JOIN revisions r ON p.name = r.name AND p.current = r.revision
	LEFT JOIN aliases a ON p.name = a.target
	WHERE p.blocked = 0 AND r.blocked = 0`

export class Registry {
	readonly Db: Database
	readonly Storage: Storage

	constructor(
		Directory: string,
		readonly Origin: string,
	) {
		this.Storage = new Storage(Directory)
		this.Db = new Database(join(Directory, "registry.sqlite"), { create: true, strict: true })
		this.Db.exec(
			"PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
		)
		this.Db.exec(readFileSync(AtRoot("server", "schema.sql"), "utf8"))
		this.Change(() => {})
	}

	private Change<T>(Apply: () => T) {
		// Readers see a new revision only after its matching client has been built.
		return this.Db.transaction(() => {
			const Result = Apply()
			const Entries = this.Db.query<Entry, []>(
				`SELECT name,revision,digest FROM (${LivePackages}) ORDER BY name`,
			).all()
			const Aliases = this.Db.query<Alias, []>(
				`SELECT alias AS name, name AS target FROM (${LivePackages}) WHERE alias IS NOT NULL ORDER BY alias`,
			).all()
			const {
				client: Client,
				registry: IndexJson,
				etag: Etag,
			} = BuildClient(this.Origin, Entries, Aliases)
			this.Db.run("INSERT OR REPLACE INTO builds VALUES (1,?,?,?)", [Client, IndexJson, Etag])
			return Result
		}).immediate()
	}

	Snapshot() {
		return this.Db.query<Build, []>("SELECT * FROM builds WHERE id = 1").get()!
	}

	async Publish({
		owner: Owner,
		manifest: Manifest,
		source: Source,
		repository: Repository,
		sha: Sha,
	}: Submission) {
		const Name = PackageName(Owner, Manifest.name)
		const Key = await this.Storage.Save(Source)

		return this.Change(() => {
			const Id = Repository?.repo_id ?? null
			const Existing = this.Db.query<
				{
					name: string
					repo_id: number | null
					owner_id: number | null
					blocked: number
					current: number | null
				},
				[string, number | null]
			>("SELECT * FROM packages WHERE name = ? OR repo_id = ?").all(Name, Id)

			if (
				Existing.some(
					(Row) =>
						Row.name !== Name ||
						Row.repo_id !== Id ||
						Row.owner_id !== (Repository?.owner_id ?? null),
				)
			) {
				throw new Problem(
					"This name or repository already belongs to a different package.",
					409,
				)
			}
			if (Existing[0]?.blocked) throw new Problem("This package is blocked.", 403)
			if (
				this.Db.query(
					"SELECT 1 FROM revisions WHERE name=? AND digest=? AND blocked=1",
				).get(Name, Key)
			) {
				throw new Problem("This revision is blocked.", 403)
			}

			this.Db.run(
				`INSERT INTO packages (name,owner_id,repo_id,repo,branch,installation_id)
				VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET
				repo=excluded.repo,branch=excluded.branch,installation_id=excluded.installation_id`,
				[
					Name,
					Repository?.owner_id ?? null,
					Id,
					Repository?.repo ?? null,
					Repository?.branch ?? null,
					Repository?.installation_id ?? null,
				],
			)

			const Current = this.Find(Name)
			if (
				Current &&
				Current.digest === Key &&
				Current.description === Manifest.description &&
				Current.entry === Manifest.main &&
				Current.version === Manifest.version
			) {
				return Current
			}

			const { revision: Revision } = this.Db.query<{ revision: number }, [string]>(
				"SELECT coalesce(max(revision),0)+1 AS revision FROM revisions WHERE name=?",
			).get(Name)!
			this.Db.run(
				`INSERT INTO revisions (name,revision,digest,bytes,description,version,entry,sha)
				VALUES (?,?,?,?,?,?,?,?)`,
				[
					Name,
					Revision,
					Key,
					Buffer.byteLength(Source),
					Manifest.description,
					Manifest.version,
					Manifest.main,
					Sha ?? null,
				],
			)
			this.Db.run("UPDATE packages SET current=? WHERE name=?", [Revision, Name])
			return this.Find(Name)!
		})
	}

	Search(Term = "", Limit = 60, Offset = 0) {
		const Needle = Term.trim().toLowerCase()
		return this.Db.query<Listing, [string, string, string, number, number]>(
			`${LivePackages}
			AND (instr(p.name,?) OR instr(lower(r.description),?) OR instr(a.name,?))
			ORDER BY r.published_at DESC, p.name LIMIT ? OFFSET ?`,
		).all(Needle, Needle, Needle, Limit, Offset)
	}

	Find(Name: string) {
		return this.Db.query<Listing, [string, string]>(
			`${LivePackages} AND (p.name=? OR a.name=?)`,
		).get(Name, Name)
	}

	History(Name: string) {
		return this.Db.query<Revision, [string]>(
			"SELECT * FROM revisions WHERE name=? AND blocked=0 ORDER BY revision DESC",
		).all(Name)
	}

	Revision(Name: string, Revision: number) {
		const Row = this.Db.query<Revision, [string, number]>(
			`SELECT r.* FROM revisions r
			JOIN packages p ON r.name=p.name WHERE p.name=? AND r.revision=? AND p.blocked=0`,
		).get(Name, Revision)
		if (!Row) throw new Problem("Package revision not found.", 404)
		if (Row.blocked) throw new Problem("This revision has been withdrawn.", 410)
		return Row
	}

	Source(Name: string, Revision: number) {
		return this.Storage.Read(this.Revision(Name, Revision).digest)
	}

	Alias(Short: string, Target: string) {
		if (!NamePattern.test(Short)) throw new Problem("Choose a short lowercase name.")
		const Package = this.Find(Target)
		if (!Package || Package.name !== Target)
			throw new Problem("Use a published @owner/name.", 404)
		this.Change(() => {
			this.Db.run("DELETE FROM aliases WHERE target=? OR name=?", [Target, Short])
			this.Db.run("INSERT INTO aliases VALUES (?,?)", [Short, Target])
		})
	}

	Unalias(Short: string) {
		this.Change(() => this.Db.run("DELETE FROM aliases WHERE name=?", [Short]))
	}

	Rollback(Name: string, Revision: number) {
		this.Change(() => {
			this.Source(Name, Revision)
			this.Db.run("UPDATE packages SET current=? WHERE name=?", [Revision, Name])
		})
	}

	Block(Name: string, Revision?: number) {
		this.Change(() => {
			if (Revision === undefined) {
				if (!this.Db.run("UPDATE packages SET blocked=1 WHERE name=?", [Name]).changes) {
					throw new Problem("Package not found.", 404)
				}
				return
			}
			const Row = this.Revision(Name, Revision)
			this.Db.run("UPDATE revisions SET blocked=1 WHERE name=? AND digest=?", [
				Name,
				Row.digest,
			])
			this.Db.run(
				`UPDATE packages SET current=(
					SELECT max(revision) FROM revisions
					WHERE name=packages.name AND blocked=0 AND revision < packages.current
				) WHERE name=? AND current IN (SELECT revision FROM revisions WHERE name=? AND blocked=1)`,
				[Name, Name],
			)
		})
	}

	Repository(Id: number) {
		return this.Db.query<Repository & { name: string }, [number]>(
			"SELECT * FROM packages WHERE repo_id=? AND blocked=0",
		).get(Id)
	}

	Report(Name: string, Revision: number, Reason: string) {
		if (Reason.trim().length < 5 || Reason.length > 1000)
			throw new Problem("Describe the problem in 5 to 1,000 characters.")
		this.Revision(Name, Revision)
		this.Db.run("INSERT INTO reports (name,revision,reason) VALUES (?,?,?)", [
			Name,
			Revision,
			Reason.trim(),
		])
	}

	Close() {
		this.Db.close()
	}
}
