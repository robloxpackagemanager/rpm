import { AtRoot } from "./config"
import { ReadLocal } from "./package"
import type { Registry } from "./registry"

export async function Examples(Store: Registry) {
	for (const Name of ["concurrency", "memo", "queue", "class", "cleanup", "signal", "job"]) {
		const Package = ReadLocal(AtRoot("examples", Name))
		const Target = `@local/${Name}`
		const Existing = Store.Db.query<{ blocked: number }, [string]>(
			"SELECT blocked FROM packages WHERE name = ?",
		).get(Target)
		// Publish each version once so a restart never undoes a rollback or a block.
		if (
			Existing?.blocked ||
			Store.Db.query("SELECT 1 FROM revisions WHERE name = ? AND version = ?").get(
				Target,
				Package.manifest.version,
			)
		)
			continue
		await Store.Publish({ owner: "local", ...Package })
		if (!Existing) Store.Alias(Name, Target)
	}
}
