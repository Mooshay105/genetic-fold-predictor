"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useState } from "react";
import type { ServerStatus, StatusJob } from "@/server/src/status";
import { ServerInfo, parseServerLink } from "@/utils/fold-server-api";
import { checkServerUpdate, getServerInfo, getServerStatus, setServerAudit, startServerUpdate } from "@/utils/fold-server-client";
import { LOCAL_ENGINES, MODEL_LABELS } from "@/utils/models";
import { OrgServerList, addOrgServer, getServerTicket, listOrgServers, removeOrgServer } from "@/utils/org-server-actions";
import { MAX_SERVER_NAME_LENGTH, OrgServer } from "@/utils/org-servers";
import { button, control } from "./ui";

const STATUS_POLL_MS = 5_000;

/** Class names shared by the panels on this page. */
const s = {
	button,
	field: `${control} min-w-0`,
	box: "border border-line/40 rounded-xl p-3 flex flex-col gap-2",
	heading: "text-xl font-bold",
	muted: "text-secondary-font-color",
	error: "text-red-400",
	table: "border border-line/30 rounded-lg",
};

function gib(bytes: number): string {
	return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function since(iso: string | undefined): string {
	return iso ? new Date(iso).toLocaleString() : "";
}

function jobLabel(job: StatusJob): string {
	if (job.status === "queued") return `Queued #${(job.position ?? 0) + 1}`;
	if (job.status === "running") return job.progress?.percent !== undefined ? `Running ${job.progress.percent}%` : "Running";
	if (job.status === "done") return "Done";
	if (job.status === "failed") return "Failed";
	return "Cancelled";
}

function ServerAdminPanel({ server }: { server: OrgServer }) {
	const [status, setStatus] = useState<ServerStatus | null>(null);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);

	const withConnection = useCallback(
		async <T,>(run: (connection: { url: string; token: string }) => Promise<T>): Promise<T | null> => {
			const ticket = await getServerTicket(server.id);
			if (!ticket.ok) {
				setMessage(ticket.message);
				return null;
			}
			try {
				return await run(ticket.value.connection);
			} catch (error) {
				setMessage(error instanceof Error ? error.message : "Could not reach the server.");
				return null;
			}
		},
		[server.id],
	);

	useEffect(() => {
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let connection: { url: string; token: string } | null = null;
		let expiresAt = 0;
		const poll = async () => {
			if (!connection || Date.now() > expiresAt - 60_000) {
				const ticket = await getServerTicket(server.id).catch(() => null);
				if (!live) return;
				if (!ticket?.ok) {
					setStatus(null);
					setMessage(ticket?.message ?? "Could not get access to the server.");
					timer = setTimeout(poll, STATUS_POLL_MS * 6);
					return;
				}
				connection = ticket.value.connection;
				expiresAt = ticket.value.expiresAt;
			}
			try {
				const next = await getServerStatus(connection);
				if (!live) return;
				setStatus(next);
				setMessage("");
			} catch (error) {
				if (!live) return;
				setStatus(null);
				setMessage(error instanceof Error ? error.message : "Could not reach the server.");
			}
			if (live) timer = setTimeout(poll, document.visibilityState === "visible" ? STATUS_POLL_MS : STATUS_POLL_MS * 6);
		};
		poll();
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [server.id]);

	const check = async () => {
		setBusy(true);
		const result = await withConnection(checkServerUpdate);
		if (result && status) setStatus({ ...status, available: result });
		setBusy(false);
	};

	const update = async () => {
		if (!window.confirm(`Install the newest fold-server on ${server.name} and restart it? A running job finishes first.`)) return;
		setBusy(true);
		const result = await withConnection(startServerUpdate);
		if (result) setMessage(`Installing fold-server ${result.version}. The server restarts when it is done.`);
		setBusy(false);
	};

	const toggleAudit = async (enabled: boolean) => {
		if (!enabled && !window.confirm(`Stop recording refused jobs on ${server.name}? Existing entries stay until they expire.`)) return;
		setBusy(true);
		const result = await withConnection((connection) => setServerAudit(connection, enabled));
		if (result && status) setStatus({ ...status, audit: result });
		setBusy(false);
	};

	const updating = status?.update && ["installing", "waiting", "restarting"].includes(status.update.phase);

	return (
		<div className="flex flex-col gap-2">
			{message && <p className={`${s.error} [overflow-wrap:anywhere]`}>{message}</p>}
			{status === null ? (
				!message && <p className={s.muted}>Loading status...</p>
			) : (
				<>
					<p>
						fold-server {status.version} on the {status.channel} channel, running since {since(status.startedAt)}.{" "}
						<span className={s.muted}>
							{status.engines
								? `Engines: ${LOCAL_ENGINES.filter((e) => status.engines?.[e]?.found).map((e) => MODEL_LABELS[e]).join(", ") || "none found"}`
								: `Boltz ${status.boltz.found ? "found" : "not found"}`}{" "}
							({status.boltz.accelerator.toUpperCase()},{" "}
							{status.boltz.workers ?? 1} worker{(status.boltz.workers ?? 1) === 1 ? "" : "s"}, MSA {status.boltz.msaMode ?? "none"}
							{status.boltz.memoryLimit ? `, RAM limit ${status.boltz.memoryLimit}` : ""}).
						</span>
					</p>
					<p>
						CPU {status.system.cpuPercent === null ? "-" : `${Math.round(status.system.cpuPercent)}%`} of {status.system.cores} cores, RAM{" "}
						{gib(status.system.memory.used)} / {gib(status.system.memory.total)}
						{status.system.swap ? `, swap ${gib(status.system.swap.used)} / ${gib(status.system.swap.total)}` : ""}.
					</p>

					<div className="flex flex-row flex-wrap items-center gap-2">
						{status.update ? (
							<span className={status.update.phase === "failed" ? s.error : ""}>
								{status.update.phase === "failed"
									? `Update to ${status.update.version} failed: ${status.update.error ?? "unknown error"}`
									: status.update.phase === "manual"
										? `Installed ${status.update.version}. Run "${status.update.command}" on the server to use it.`
										: status.update.phase === "waiting"
											? `Updating to ${status.update.version} once "${status.update.waitingFor ?? "the running job"}" finishes.`
											: `Updating to ${status.update.version} (${status.update.phase}).`}
							</span>
						) : status.available?.available ? (
							<span>fold-server {status.available.latest} is available.</span>
						) : (
							<span className={s.muted}>{status.available ? "Up to date." : "Not checked for updates yet."}</span>
						)}
						<button className={s.button} disabled={busy} onClick={check}>
							Check for updates
						</button>
						{status.canUpdate && status.available?.available && (
							<button className={s.button} disabled={busy || !!updating} onClick={update}>
								Update and restart
							</button>
						)}
						{!status.canUpdate && <span className={s.muted}>This server runs from source, so update it with git pull.</span>}
					</div>
					{status.available?.available &&
						status.available.newer.map((release) =>
							release.notice ? (
								<details key={release.version}>
									<summary className="cursor-pointer">
										What is new in {release.version}
										{release.emergency ? ` (emergency level ${release.emergency})` : ""}
									</summary>
									<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{release.notice}</p>
								</details>
							) : null,
						)}

					<div className={`${s.table} overflow-x-auto`}>
						<table className="w-full text-sm">
							<thead>
								<tr className="text-left">
									<th className="px-2 py-1">Job</th>
									<th className="px-2 py-1">Added by</th>
									<th className="px-2 py-1">Status</th>
									<th className="px-2 py-1">Residues</th>
									<th className="px-2 py-1">Created</th>
								</tr>
							</thead>
							<tbody>
								{status.jobs.length === 0 && (
									<tr>
										<td colSpan={5} className={`px-2 py-2 ${s.muted}`}>
											No jobs yet.
										</td>
									</tr>
								)}
								{status.jobs.map((job) => (
									<tr key={job.id} className="align-top">
										<td className="px-2 py-1 [overflow-wrap:anywhere]">
											{job.name}
											{job.error && <div className={`${s.error} text-xs`}>{job.error}</div>}
										</td>
										<td className="px-2 py-1">{job.ownerName ?? job.owner ?? <span className={s.muted}>server</span>}</td>
										<td className="px-2 py-1 whitespace-nowrap">{jobLabel(job)}</td>
										<td className="px-2 py-1">{job.residues}</td>
										<td className="px-2 py-1 whitespace-nowrap">{since(job.createdAt)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>

					{status.audit && (
						<details>
							<summary className="cursor-pointer">
								Screening refusals ({status.audit.enabled ? `${status.audit.entries.length} recent` : "not recorded"})
							</summary>
							<div className="flex flex-col gap-2 pt-2">
								<label className="flex flex-row items-center gap-2">
									<input type="checkbox" checked={status.audit.enabled} disabled={busy} onChange={(event) => toggleAudit(event.target.checked)} />
									Record refused jobs (time, who asked, provider and outcome; never sequences). Entries are kept for {status.audit.retentionDays} days.
								</label>
								{status.audit.entries.length > 0 && (
									<div className={`${s.table} overflow-x-auto`}>
										<table className="w-full text-sm">
											<thead>
												<tr className="text-left">
													<th className="px-2 py-1">When</th>
													<th className="px-2 py-1">Who</th>
													<th className="px-2 py-1">Outcome</th>
													<th className="px-2 py-1">Provider</th>
												</tr>
											</thead>
											<tbody>
												{status.audit.entries.map((entry, index) => (
													<tr key={`${entry.at}-${index}`}>
														<td className="px-2 py-1 whitespace-nowrap">{new Date(entry.at).toLocaleString()}</td>
														<td className="px-2 py-1 [overflow-wrap:anywhere]">{entry.requester ?? "-"}</td>
														<td className="px-2 py-1">{entry.outcome === "unavailable" ? "Provider unavailable" : "Refused"}</td>
														<td className="px-2 py-1">{entry.provider ?? "none configured"}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
							</div>
						</details>
					)}

					<details>
						<summary className="cursor-pointer">Log ({status.log.length} lines)</summary>
						<pre className={`${s.table} p-2 text-xs max-h-80 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]`}>
							{status.log.map((line) => `${new Date(line.at).toLocaleTimeString()}  ${line.text}`).join("\n")}
						</pre>
					</details>
				</>
			)}
		</div>
	);
}

function ServerMemberPanel({ server }: { server: OrgServer }) {
	const [info, setInfo] = useState<ServerInfo | null>(null);
	const [message, setMessage] = useState("");

	useEffect(() => {
		let live = true;
		(async () => {
			const ticket = await getServerTicket(server.id);
			if (!live) return;
			if (!ticket.ok) {
				setMessage(ticket.message);
				return;
			}
			try {
				const next = await getServerInfo(ticket.value.connection);
				if (live) setInfo(next);
			} catch (error) {
				if (live) setMessage(error instanceof Error ? error.message : "Could not reach the server.");
			}
		})();
		return () => {
			live = false;
		};
	}, [server.id]);

	if (message) return <p className={`${s.error} [overflow-wrap:anywhere]`}>{message}</p>;
	if (!info) return <p className={s.muted}>Checking...</p>;
	return (
		<p>
			fold-server {info.version}: {info.queued} queued, {info.running} running.
		</p>
	);
}

function AddServerForm({ onAdded }: { onAdded: (servers: OrgServer[]) => void }) {
	const [name, setName] = useState("");
	const [link, setLink] = useState("");
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);

	return (
		<form
			className="flex flex-col gap-2"
			onSubmit={async (event) => {
				event.preventDefault();
				const parsed = parseServerLink(link);
				if (!parsed.ok) {
					setMessage(parsed.message);
					return;
				}
				setBusy(true);
				setMessage("");
				let warning = "";
				try {
					const info = await getServerInfo(parsed.connection);
					if (!info.role) {
						setMessage("This version of fold-server predates organization access. Connect directly in Fold servers or upgrade to share it.");
						setBusy(false);
						return;
					}
					if (info.role !== "admin") {
						setMessage("That link has a per-user token. Use the admin link that fold-server start or fold-server link prints.");
						setBusy(false);
						return;
					}
				} catch (error) {
					const status = (error as { status?: number }).status;
					if (status !== 0) {
						setMessage(error instanceof Error ? error.message : "The server rejected the link.");
						setBusy(false);
						return;
					}
					warning = "Added, but this browser could not reach the server. Members on other networks may still reach it.";
				}
				const result = await addOrgServer(name, link);
				setBusy(false);
				if (!result.ok) {
					setMessage(result.message);
					return;
				}
				setName("");
				setLink("");
				setMessage(warning);
				onAdded(result.value);
			}}
		>
			<p className={s.muted}>
				Run <code>fold-server link</code> on the server and paste the link it prints. Members never see the link; the site
				gives them short-lived access instead, and the server shows who added each job.
			</p>
			<div className="flex flex-row flex-wrap gap-2">
				<input
					aria-label="Server name"
					value={name}
					onChange={(event) => setName(event.target.value)}
					placeholder="Lab GPU box"
					maxLength={MAX_SERVER_NAME_LENGTH}
					className={`${s.field} w-40`}
				/>
				<input
					aria-label="Server link"
					type="url"
					value={link}
					onChange={(event) => {
						const next = event.target.value;
						const before = parseServerLink(link);
						const after = parseServerLink(next);
						const filled = before.ok ? (before.name ?? "") : "";
						if (after.ok && after.name && (name.trim() === "" || name === filled)) {
							setName(after.name.slice(0, MAX_SERVER_NAME_LENGTH));
						}
						setLink(next);
					}}
					placeholder="https://gpu.example.ts.net/#token=..."
					className={`${s.field} flex-1`}
				/>
				<button type="submit" className={s.button} disabled={busy || name.trim() === "" || link.trim() === ""}>
					{busy ? "Adding..." : "Add server"}
				</button>
			</div>
			{message && <p className={`${s.error} [overflow-wrap:anywhere]`}>{message}</p>}
		</form>
	);
}

export function OrgServersPanel() {
	const { isLoaded, isSignedIn, userId, orgId, orgRole } = useAuth();
	const [list, setList] = useState<(OrgServerList & { key: string }) | null>(null);
	const [message, setMessage] = useState("");
	const key = JSON.stringify([userId, orgId, orgRole]);

	useEffect(() => {
		if (!isLoaded || !isSignedIn || !orgId) return;
		let live = true;
		listOrgServers().then((result) => {
			if (!live) return;
			if (result.ok && result.value.orgId === orgId) setList({ ...result.value, key });
			else if (result.ok) setMessage("Organization changed. Please reopen Settings.");
			else setMessage(result.message);
		});
		return () => {
			live = false;
		};
	}, [isLoaded, isSignedIn, orgId, key]);

	const current = list && list.key === key ? list : null;

	const remove = async (server: OrgServer) => {
		if (!window.confirm(`Remove ${server.name} from this organization? Members cannot renew access. Existing tickets work until they expire.`)) return;
		const result = await removeOrgServer(server.id);
		if (!result.ok) setMessage(result.message);
		else if (current) setList({ ...current, servers: result.value });
	};

	if (!isLoaded) return <p className={s.muted}>Loading...</p>;
	if (!isSignedIn) return <p>Sign in to share fold servers with an organization.</p>;
	if (!orgId) {
		return (
			<p className={s.muted}>Pick or create an organization with the menu next to your avatar to share fold servers with its members.</p>
		);
	}

	return (
		<section className="flex flex-col gap-3">
			<p className={s.muted}>
				Members can view their results. New predictions are paused. Admins can check server status, jobs and logs here.
			</p>
			{message && <p className={s.error}>{message}</p>}
			{current === null ? (
				<p className={s.muted}>Loading...</p>
			) : (
				<>
					{current.billing && (
						<a href="/app/billing" className="self-start underline">
							{current.billing === "test" ? "Billing (Stripe test mode)" : "Billing"}
						</a>
					)}
					{current.hostedPlan && (
						<section className={s.box}>
							<h3 className="font-bold">Hosted predictions preview</h3>
							<p className={s.muted}>
								{"message" in current.hostedPlan ? current.hostedPlan.message :
									current.hostedPlan.plan === "pro" ? "Pro has a monthly organization fee plus usage charges, with no weekly prediction limit." :
									`Enterprise includes ${current.hostedPlan.limit} predictions per rolling seven days for this organization.`}
							</p>
							<p className={s.muted}>Hosted predictions are paused. An organization admin can check billing options.</p>
						</section>
					)}
					{current.servers.length === 0 && (
						<p className={s.muted}>
							{current.isAdmin ? "No servers yet. Add one below." : "No servers yet. Ask an organization admin to add one."}
						</p>
					)}
					{current.servers.map((server) => (
						<div key={server.id} className={`${s.box} !gap-1`}>
							<div className="flex flex-row flex-wrap items-baseline gap-2">
								<h3 className="font-bold">{server.name}</h3>
								<span className={`${s.muted} text-sm [overflow-wrap:anywhere]`}>
									{server.url}, added by {server.addedBy}
								</span>
								{current.isAdmin && (
									<button className={`${s.button} ml-auto`} onClick={() => remove(server)}>
										Remove
									</button>
								)}
							</div>
							{current.isAdmin ? <ServerAdminPanel server={server} /> : <ServerMemberPanel server={server} />}
						</div>
					))}
					{current.isAdmin && <AddServerForm onAdded={(servers) => setList({ ...current, servers })} />}
				</>
			)}
		</section>
	);
}
