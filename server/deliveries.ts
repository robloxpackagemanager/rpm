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
	private Busy = false

	constructor(
		private readonly Store: Registry,
		private readonly GitHubApp: GitHub,
	) {}

	async Accept(Headers: Headers, Body: string) {
		const Signature = Headers.get("x-hub-signature-256")
		if (
			!Signature ||
			!Body ||
			!(await verify(this.GitHubApp.Config.webhookSecret, Body, Signature))
		) {
			throw new Problem("Invalid GitHub signature.", 401)
		}
		const Id = Headers.get("x-github-delivery")
		if (!Id || !/^[a-zA-Z0-9-]{1,80}$/.test(Id))
			throw new Problem("Missing GitHub delivery ID.")
		if (Headers.get("x-github-event") !== "push") return false
		let Push: Push
		try {
			Push = JSON.parse(Body)
		} catch {
			throw new Problem("Invalid webhook body.")
		}
		if (!Push?.repository?.id || !Push.installation?.id || Push.deleted) return false
		const Package = this.Store.Repository(Push.repository.id)
		if (
			!Package ||
			Push.installation.id !== Package.installation_id ||
			Push.ref !== `refs/heads/${Package.branch}`
		)
			return false
		const Result = this.Store.Db.run(
			"INSERT OR IGNORE INTO deliveries (id,package) VALUES (?,?)",
			[Id, Package.name],
		)
		return Result.changes === 1
	}

	async Drain() {
		if (this.Busy) return
		this.Busy = true
		try {
			const Db = this.Store.Db
			const Next = Db.query<Job, []>(`SELECT d.*,p.repo_id,p.installation_id FROM deliveries d
				JOIN packages p ON d.package=p.name
				WHERE finished IS NULL AND next_attempt<=unixepoch() ORDER BY d.rowid LIMIT 1`)
			for (let Index = 0; Index < 20; Index++) {
				const Job = Next.get()
				if (!Job) break
				try {
					await this.GitHubApp.Update(Job.repo_id, Job.installation_id)
					Db.run("UPDATE deliveries SET finished=unixepoch(),error=NULL WHERE id=?", [
						Job.id,
					])
				} catch (Failure) {
					const Message =
						Failure instanceof Problem ? Failure.message : "Couldn't fetch this update."
					const Retry =
						Job.attempts < 4 &&
						(!(Failure instanceof Problem) || [429, 502, 503].includes(Failure.status))
					const Delay = Math.min(900, 15 * 4 ** Job.attempts)
					Db.run(
						`UPDATE deliveries SET attempts=attempts+1, error=?, next_attempt=unixepoch()+?,
						finished=CASE WHEN ? THEN NULL ELSE unixepoch() END WHERE id=?`,
						[Message, Delay, Number(Retry), Job.id],
					)
					console.warn(`${Job.package}: ${Message}`)
				}
			}
			Db.run("DELETE FROM deliveries WHERE finished < unixepoch()-604800")
		} finally {
			this.Busy = false
		}
	}
}
