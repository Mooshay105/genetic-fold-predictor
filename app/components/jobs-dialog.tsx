"use client";

import { useAccountDialogs } from "./account-dialogs";
import { useState } from "react";
import { CrossIcon } from "./icons";
import { button, dialogClass } from "./ui";
import { useModal } from "./use-modal";
import { MODEL_LABELS, Predictor } from "./use-predictor";
import { describeJob, jobResidues, screeningInputProblem, type Job } from "@/utils/fold-server-api";

function RetryJob({ p, job, disabled }: { p: Predictor; job: Job; disabled: boolean }) {
	const problem = screeningInputProblem(p.server.info?.screeningInputs, job.chains);
	return (
		<>
			<button onClick={() => p.retryServerJob(job)} disabled={disabled || !!problem} className={button}>
				Retry
			</button>
			{problem && <span className="text-xs text-amber-300">{problem}</span>}
		</>
	);
}

export function JobsDialog({ p, canSubmit, screeningNotice }: { p: Predictor; canSubmit: boolean; screeningNotice: React.ReactNode }) {
	const [deleteError, setDeleteError] = useState(false);
	if (!p.serverOpen && deleteError) setDeleteError(false);
	const [tab, setTab] = useState<"server" | "history">("server");
	const [modalRef, onBackdropClick] = useModal(p.serverOpen, () => p.setServerOpen(false));
	const { server } = p;
	const busy = p.serverBusy || server.checking;
	const { openSettings: openAccountSettings } = useAccountDialogs();
	const openSettings = (page: "fold-servers") => {
		p.setServerOpen(false);
		openAccountSettings(page);
	};

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className={`${dialogClass} w-[min(48rem,calc(100vw-2rem))]`}
		>
			<div className="flex flex-col max-h-[85vh] max-md:max-h-[calc(100dvh-1rem)] p-3 gap-3">
				<div className="flex flex-row justify-between items-center gap-2">
					<h2 className="text-xl font-bold">Jobs and history</h2>
					<button
						onClick={() => p.setServerOpen(false)}
						aria-label="Close"
						className="rounded p-1 hover:bg-line/10 cursor-pointer max-md:min-h-10 max-md:min-w-10 inline-flex items-center justify-center"
					>
						<CrossIcon />
					</button>
				</div>

				<div className="flex flex-row flex-wrap gap-2 border-b border-line/30 pb-2 text-sm">
					<button
						type="button"
						onClick={() => setTab("server")}
						className={`${button} ${tab === "server" ? "!bg-line !text-background font-bold" : ""}`}
					>
						Fold-server jobs ({server.jobs.length})
					</button>
					<button
						type="button"
						onClick={() => setTab("history")}
						className={`${button} ${tab === "history" ? "!bg-line !text-background font-bold" : ""}`}
					>
						Earlier runs in this browser ({p.history.length})
					</button>
				</div>

				{p.serverOpen && tab === "server" && (
					<>
						{server.connection && screeningNotice}
						{server.connection === null ? (
							<div className="flex flex-col gap-3 py-6 items-center text-center">
								<p className="text-secondary-font-color max-w-md">
									Connect a server to view its results, or choose Earlier runs to see results saved in this browser.
								</p>
								<button type="button" className={button} onClick={() => openSettings("fold-servers")}>
									Connect one in Settings
								</button>
							</div>
						) : (
							<div className="flex flex-row flex-wrap items-center gap-2 text-sm">
								<span className={`w-2 h-2 rounded-full ${server.info ? "bg-green-400" : "bg-red-400"}`} aria-hidden />
								<span className="text-secondary-font-color min-w-0 truncate flex-1">
									{server.info
										? `${server.orgServer?.name ?? server.connection.url} · ${server.info.queued} queued, ${server.info.running} running${server.info.workers ? ` (${server.info.workers}w)` : ""}${server.info.engines && server.info.engines.length > 0 ? ` · ${server.info.engines.map((e) => MODEL_LABELS[e]).join(", ")}` : ""}${server.info.user ? ` · ${server.info.user}` : ""}`
										: `${server.orgServer?.name ?? server.connection.url} · not reachable`}
								</span>
								<button onClick={() => server.refresh()} disabled={busy} className={button}>
									Refresh
								</button>
								<button onClick={p.queueCurrent} disabled={!canSubmit || !!p.screeningProblem || busy || p.inputs.length === 0} className={button}>
									Queue chains
								</button>
								{server.jobs.length > 0 && (
									<button onClick={p.exportServerJobsCsv} className={button}>
										Export CSV
									</button>
								)}
								<button type="button" onClick={() => openSettings("fold-servers")} className={button}>
									Change server
								</button>
							</div>
						)}

						{server.status && (
							<p role="alert" className="text-red-400 text-sm [overflow-wrap:anywhere]">
								{server.status}
							</p>
						)}

						{server.connection !== null && (
							<ul className="min-h-0 flex-1 overflow-y-auto flex flex-col gap-1 pr-1">
								{server.jobs.length === 0 && (
									<li className="text-secondary-font-color px-2 py-6 text-center">
										No jobs yet. Queue current chains or start a batch screen.
									</li>
								)}
								{server.jobs.map((job) => (
									<li key={job.id} className="flex flex-col gap-1 rounded border border-line/30 px-2 py-1.5">
										<div className="flex flex-row flex-wrap items-center gap-2">
											<span className="font-bold min-w-0 truncate flex-1">
												{job.name}
												{job.owner ? (
													<span className="ml-2 text-xs font-normal text-secondary-font-color">
														by {job.ownerName ?? job.owner}
													</span>
												) : null}
											</span>
											<span
												className={`text-sm ${job.status === "failed" ? "text-red-400" : job.status === "done" ? "text-green-400" : "text-secondary-font-color"}`}
											>
												{describeJob(job)}
											</span>
										</div>
										<div className="flex flex-row flex-wrap items-center gap-2 text-sm">
											<span className="text-secondary-font-color flex-1 text-xs">
												{MODEL_LABELS[job.model ?? "boltz2"]} · {job.chains.length} entit{job.chains.length === 1 ? "y" : "ies"}, {jobResidues(job)} residues
												{job.summary?.meanPlddt !== undefined ? ` · pLDDT ${job.summary.meanPlddt.toFixed(1)}` : ""}
												{job.summary?.ptm !== undefined ? ` · pTM ${job.summary.ptm.toFixed(2)}` : ""}
												{job.summary?.iptm !== undefined ? ` · ipTM ${job.summary.iptm.toFixed(2)}` : ""}
												{" · "}
												{new Date(job.createdAt).toLocaleString()}
											</span>
											{job.status === "done" && (
												<button onClick={() => p.openJob(job)} disabled={busy} className={button}>
													Open
												</button>
											)}
											{server.info?.supportsCancelAndRetry && (job.status === "screening" || job.status === "queued" || job.status === "running") && (
												<button onClick={() => p.cancelServerJob(job)} disabled={busy} className={button}>
													Cancel
												</button>
											)}
											{server.info?.supportsCancelAndRetry && (job.status === "failed" || job.status === "cancelled") && (
												<RetryJob p={p} job={job} disabled={!canSubmit || busy} />
											)}
											{job.status !== "done" && job.status !== "running" && (
												<button onClick={() => p.editJob(job)} disabled={!canSubmit || busy} className={button}>
													Edit
												</button>
											)}
											<button onClick={() => p.removeJob(job)} disabled={busy} className={button}>
												Delete
											</button>
										</div>
										{job.screening?.note && (
											<p className="text-xs text-secondary-font-color [overflow-wrap:anywhere]">
												{job.screening.note}
											</p>
										)}
										{job.error && (
											<p className="text-xs text-red-400 max-h-24 overflow-y-auto [overflow-wrap:anywhere]">
												{job.error}
											</p>
										)}
									</li>
								))}
							</ul>
						)}
					</>
				)}

				{deleteError && tab === "history" && (
					<p role="alert" className="text-red-400">Could not delete this entry from browser history.</p>
				)}
				{p.serverOpen && tab === "history" && (
					<ul className="min-h-0 flex-1 overflow-y-auto flex flex-col gap-1 pr-1">
						{p.history.length === 0 && (
							<li className="text-secondary-font-color px-2 py-6 text-center">
								No earlier runs are saved in this browser. Finished fold-server jobs stay on the server under Fold-server jobs.
							</li>
						)}
						{p.history.map((rec) => (
							<li key={rec.id} className="flex flex-row flex-wrap items-center gap-2 rounded border border-line/30 px-2 py-1.5 text-sm">
								<div className="flex-1 min-w-0">
									<p className="font-bold truncate">{rec.name}</p>
									<p className="text-xs text-secondary-font-color">
										{MODEL_LABELS[rec.provenance.model]} · {rec.chains} chains, {rec.residues} residues
										{rec.summary?.meanPlddt !== undefined ? ` · pLDDT ${rec.summary.meanPlddt.toFixed(1)}` : ""}
										{rec.summary?.ptm !== undefined ? ` · pTM ${rec.summary.ptm.toFixed(2)}` : ""}
										{" · "}
										{new Date(rec.provenance.timestamp).toLocaleString()}
									</p>
								</div>
								<button onClick={() => p.openHistoryRun(rec)} className={button}>
									Open
								</button>
								{p.structure && (
									<button
										onClick={() => {
											const m = rec.models[0];
											if (m) {
												p.alignAgainstStructure({ label: rec.name, text: m.text, format: m.format });
												p.setServerOpen(false);
											}
										}}
										className={button}
									>
										Align
									</button>
								)}
								<button onClick={() => setDeleteError(!p.removeHistoryRun(rec.id))} className={button}>
									Delete
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
		</dialog>
	);
}
