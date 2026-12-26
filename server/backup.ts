import { Database } from "bun:sqlite"
import { mkdirSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Registry } from "./registry"

export function Backup(Store: Registry, Directory: string) {
	mkdirSync(Directory, { mode: 0o700 })
	const Objects = join(Directory, "objects")
	mkdirSync(Objects)
	const Pending = join(Directory, "registry.sqlite.tmp")
	Store.Db.run("VACUUM INTO ?", [Pending])

	// Read the file list from the snapshot so new publishes can't change it.
	const Snapshot = new Database(Pending, { readonly: true })
	try {
		const ObjectsInUse = Snapshot.query<{ digest: string }, []>(
			"SELECT DISTINCT digest FROM revisions",
		)
		for (const { digest: Hash } of ObjectsInUse.iterate()) {
			writeFileSync(join(Objects, Hash), Store.Storage.Read(Hash), {
				flag: "wx",
				mode: 0o600,
			})
		}
	} finally {
		Snapshot.close()
	}
	renameSync(Pending, join(Directory, "registry.sqlite"))
}
