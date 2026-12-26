import { verify } from "@octokit/webhooks-methods"
import type { GitHub } from "./github"
import { Problem } from "./package"
import type { Registry } from "./registry"

type Push = {
  repository?: { id?: number }
  installation?: { id?: number }
  ref?: string
  deleted?: boolean
}
type Job = {
  id: string
  package: string
  attempts: number
  repo_id: number
  installation_id: number
}

export class Deliveries {
  private busy = false

  constructor(
    private readonly registry: Registry,
    private readonly github: GitHub,
  ) {}

  async accept(headers: Headers, body: string) {
    const signature = headers.get("x-hub-signature-256")
    if (!signature || !body || !(await verify(this.github.config.webhookSecret, body, signature))) {
      throw new Problem("Invalid GitHub signature.", 401)
    }
    const id = headers.get("x-github-delivery")
    if (!id || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Problem("Missing GitHub delivery ID.")
    if (headers.get("x-github-event") !== "push") return false
    let push: Push
    try {
      push = JSON.parse(body)
    } catch {
      throw new Problem("Invalid webhook body.")
    }
    if (!push?.repository?.id || !push.installation?.id || push.deleted) return false
    const pkg = this.registry.repository(push.repository.id)
    if (
      !pkg ||
      push.installation.id !== pkg.installation_id ||
      push.ref !== `refs/heads/${pkg.branch}`
    )
      return false
    const result = this.registry.db.run(
      "INSERT OR IGNORE INTO deliveries (id,package) VALUES (?,?)",
      [id, pkg.name],
    )
    return result.changes === 1
  }

  async drain() {
    if (this.busy) return
    this.busy = true
    try {
      const db = this.registry.db
      const next = db.query<Job, []>(`SELECT d.*,p.repo_id,p.installation_id FROM deliveries d
        JOIN packages p ON d.package=p.name
        WHERE finished IS NULL AND next_attempt<=unixepoch() ORDER BY d.rowid LIMIT 1`)
      for (let i = 0; i < 20; i++) {
        const job = next.get()
        if (!job) break
        try {
          await this.github.update(job.repo_id, job.installation_id)
          db.run("UPDATE deliveries SET finished=unixepoch(),error=NULL WHERE id=?", [job.id])
        } catch (error) {
          const message = error instanceof Problem ? error.message : "Couldn't fetch this update."
          const retry =
            job.attempts < 4 &&
            (!(error instanceof Problem) || [429, 502, 503].includes(error.status))
          const delay = Math.min(900, 15 * 4 ** job.attempts)
          db.run(
            `UPDATE deliveries SET attempts=attempts+1, error=?, next_attempt=unixepoch()+?,
            finished=CASE WHEN ? THEN NULL ELSE unixepoch() END WHERE id=?`,
            [message, delay, Number(retry), job.id],
          )
          console.warn(`${job.package}: ${message}`)
        }
      }
      db.run("DELETE FROM deliveries WHERE finished < unixepoch()-604800")
    } finally {
      this.busy = false
    }
  }
}
