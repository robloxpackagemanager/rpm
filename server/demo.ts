import { atRoot } from "./config"
import { readLocal } from "./package"
import type { Registry } from "./registry"

export async function examples(registry: Registry) {
  for (const name of ["concurrency", "signal", "memo", "queue"]) {
    if (registry.db.query("SELECT name FROM packages WHERE name = ?").get(`@local/${name}`))
      continue
    const published = await registry.publish({
      owner: "local",
      ...readLocal(atRoot("examples", name)),
    })
    registry.alias(name, published.name)
  }
}
