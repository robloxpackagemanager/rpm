import { AtRoot } from "./config"
import { ReadLocal } from "./package"
import type { Registry } from "./registry"

export async function Examples(Store: Registry) {
	for (const Name of ["concurrency", "signal", "memo", "queue"]) {
		if (Store.Db.query("SELECT name FROM packages WHERE name = ?").get(`@local/${Name}`))
			continue
		const Published = await Store.Publish({
			owner: "local",
			...ReadLocal(AtRoot("examples", Name)),
		})
		Store.Alias(Name, Published.name)
	}
}
