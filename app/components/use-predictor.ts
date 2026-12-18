"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
	BatchJobSpec,
	MetricsCsvRow,
	exportBoltzYaml,
	jobsToMetricsCsv,
	parseBoltzYaml,
	parseFasta,
} from "@/utils/bio-formats";
import {
	MakeInputExtras,
	MIN_SEQUENCE_LENGTH,
	VALID_CCD,
	appendChain,
	cleanSequence,
	fileSafeName,
	invalidResidues,
	makeInput,
	moleculeName,
	relabelChains,
	totalChainCopies,
} from "@/utils/chains";
import { NO_SCREENING_PROVIDER } from "@/utils/biosecurity";
import { authorizeJob } from "@/utils/org-server-actions";
import { parseResidues, summarizeResidues } from "@/utils/confidence";
import {
	Job,
	MAX_JOB_CHAINS,
	MAX_JOB_NAME_LENGTH,
	jobResidues,
	screeningInputProblem,
	serverMsaProblem,
	toJobChains,
	toServerOptions,
} from "@/utils/fold-server-api";
import {
	cancelJob,
	createJob,
	deleteJob,
	downloadJobArchive,
	getJobStructure,
	retryJob,
	updateJob,
} from "@/utils/fold-server-client";
import {
	LocalRunRecord,
	HISTORY_KEY,
	deleteRunHistory,
	historyReadable,
	loadRunHistory,
} from "@/utils/history";
import {
	LocalEngine,
	MODEL_CATALOG,
	MODEL_LABELS,
	PredictionModel,
	serverEngineError,
	validateChainsForModel,
} from "@/utils/models";
import { fetchPdbEntry, fetchPdbStructure } from "@/utils/pdb";
import { migrateRenamedStorage } from "@/utils/storage-keys";
import { alignStructures } from "@/utils/structure-analysis";
import {
	ConfidenceMetrics,
	Constraint,
	CustomMsa,
	LigandFormat,
	MoleculeType,
	PredictionInput,
	PredictionOptions,
	ResidueModification,
	RunProvenance,
	Structure,
	StructureModel,
	TemplateInput,
} from "@/utils/types";
import { UniprotEntry, uniprotEntryTitle } from "@/utils/uniprot";
import { DEFAULT_VIEWER_STYLE, ViewerStyle } from "@/utils/viewer-style";
import { buildResultBundle } from "@/utils/zip";
import {
	DistanceMeasurement,
	HighlightSelection,
	OverlayStructure,
} from "./molecule-viewer";
import { useFoldServer } from "./use-fold-server";
import { useSiteVersion } from "./use-site-version";

/** The sequence being typed into the "add chain" row. */
type Draft = {
	/** Molecule type of the new chain. */
	type: MoleculeType;
	/** Raw text typed so far. */
	sequence: string;
	/** Ligand format when `type === "ligand"`. */
	ligandFormat: LigandFormat;
};

/** Outcome of the last successful prediction. */
type RunInfo = {
	/** How long the request took, in milliseconds. */
	durationMs: number;
	/** Model that made the prediction. */
	model: PredictionModel;
};

export { MODEL_LABELS };

function jobName(name: string): string {
	return name.trim().slice(0, MAX_JOB_NAME_LENGTH) || "protein";
}

function checkChains(inputs: PredictionInput[]): string | null {
	if (inputs.length === 0) return "Add at least one protein, DNA, RNA, or ligand entry first.";
	if (totalChainCopies(inputs) > MAX_JOB_CHAINS) {
		return `Total chain copies exceed the maximum of ${MAX_JOB_CHAINS}.`;
	}
	for (const input of inputs) {
		if (input.type === "ligand") {
			const fmt = input.ligandFormat ?? "smiles";
			if (input.sequence.trim() === "") return `Ligand ${input.id} cannot be empty.`;
			if (fmt === "ccd" && !VALID_CCD.test(input.sequence)) {
				return `Ligand ${input.id} CCD code must be 1 to 5 uppercase letters/digits (e.g. ATP, ZN, HEM).`;
			}
			if (invalidResidues("ligand", input.sequence, fmt).length > 0) {
				return `Ligand ${input.id} has invalid ${fmt.toUpperCase()} characters.`;
			}
			continue;
		}
		if (invalidResidues(input.type, input.sequence).length > 0) {
			return `Chain ${input.id} has letters that are not valid ${moleculeName(input.type)}.`;
		}
		if (input.sequence.length < MIN_SEQUENCE_LENGTH) {
			return `Chain ${input.id} is too short. It needs at least ${MIN_SEQUENCE_LENGTH} letters.`;
		}
	}
	return null;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "Something went wrong talking to your fold server.";
}

function download(href: string, fileName: string) {
	const link = document.createElement("a");
	link.href = href;
	link.download = fileName;
	link.click();
}

function downloadBlob(blob: Blob, fileName: string) {
	const url = URL.createObjectURL(blob);
	download(url, fileName);
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let cachedHistory: LocalRunRecord[] | undefined;
const EMPTY_HISTORY: LocalRunRecord[] = [];
const historyListeners = new Set<() => void>();

function onHistoryStorage(event: StorageEvent) {
	if (event.key === HISTORY_KEY || event.key === null) notifyHistory();
}

function subscribeHistory(cb: () => void) {
	historyListeners.add(cb);
	window.addEventListener("storage", onHistoryStorage);
	return () => {
		historyListeners.delete(cb);
		if (!historyListeners.size) {
			window.removeEventListener("storage", onHistoryStorage);
			cachedHistory = undefined;
		}
	};
}

function readHistorySnapshot() {
	if (cachedHistory) return cachedHistory;
	migrateRenamedStorage();
	return cachedHistory = loadRunHistory();
}

function notifyHistory(records?: LocalRunRecord[]) {
	cachedHistory = records;
	for (const cb of historyListeners) cb();
}

export function usePredictor() {
	const [inputs, setInputs] = useState<PredictionInput[]>([]);
	const [draft, setDraft] = useState<Draft>({ type: "protein", sequence: "", ligandFormat: "smiles" });
	const [options, setOptions] = useState<PredictionOptions>({
		recyclingSteps: 3,
		samplingSteps: 50,
		diffusionSamples: 1,
		usePotentials: false,
		msaMode: "single",
	});
	const [constraints, setConstraints] = useState<Constraint[]>([]);
	const [templates, setTemplates] = useState<TemplateInput[]>([]);

	const [error, setError] = useState("");
	const [models, setModels] = useState<StructureModel[]>([]);
	const [activeModelIndex, setActiveModelIndex] = useState(0);
	const [provenance, setProvenance] = useState<RunProvenance | null>(null);
	const [activeServerJobId, setActiveServerJobId] = useState<string | null>(null);

	const [model, setModel] = useState<PredictionModel>("boltz2");
	const [name, setName] = useState("protein");
	const [searchOpen, setSearchOpen] = useState(false);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const [batchOpen, setBatchOpen] = useState(false);
	const [designOpen, setDesignOpen] = useState(false);
	const [viewerStyle, setViewerStyle] = useState<ViewerStyle>(DEFAULT_VIEWER_STYLE);
	const [hiddenChains, setHiddenChains] = useState<string[]>([]);
	const [highlight, setHighlight] = useState<HighlightSelection | null>(null);
	const [measureMode, setMeasureMode] = useState(false);
	const [measurements, setMeasurements] = useState<DistanceMeasurement[]>([]);
	const [overlay, setOverlay] = useState<OverlayStructure | null>(null);

	const [lastRun, setLastRun] = useState<RunInfo | null>(null);
	const [hasViewer, setHasViewer] = useState(false);
	const viewerRef = useRef<Mol3DViewer>(undefined);

	const server = useFoldServer();
	const site = useSiteVersion();
	const checkForSiteUpdate = site.checkForUpdate;
	const history = useSyncExternalStore(subscribeHistory, readHistorySnapshot, () => EMPTY_HISTORY);

	const [notice, setNotice] = useState("");
	const [serverOpen, setServerOpen] = useState(false);
	const [serverBusy, setServerBusy] = useState(false);
	const [editing, setEditing] = useState<{ job: Job; serverUrl: string } | null>(null);
	const connection = server.connection;
	const refreshServer = server.refresh;
	const editingJob = editing && editing.serverUrl === connection?.url ? editing.job : null;

	const activeModel: StructureModel | null = models[activeModelIndex] ?? models[0] ?? null;
	const structure: Structure | null = useMemo(
		() => (activeModel ? { text: activeModel.text, format: activeModel.format } : null),
		[activeModel],
	);
	const confidence: ConfidenceMetrics | null = activeModel?.confidence ?? null;

	const parsedResidues = useMemo(
		() => (structure ? parseResidues(structure.text, structure.format) : []),
		[structure],
	);
	const residueSummary = useMemo(() => summarizeResidues(parsedResidues), [parsedResidues]);

	const totalResidues = useMemo(
		() =>
			inputs.reduce(
				(sum, input) => sum + (input.type === "ligand" ? 0 : input.sequence.length * Math.max(1, input.copies ?? 1)),
				0,
			),
		[inputs],
	);
	const totalChains = useMemo(() => totalChainCopies(inputs), [inputs]);
	const draftCleaned = cleanSequence(draft.sequence, draft.type, draft.ligandFormat);
	const draftInvalid = invalidResidues(draft.type, draftCleaned, draft.ligandFormat);

	const hasProteinWithoutCustomMsa = useMemo(
		() => inputs.some((input) => input.type === "protein" && !input.customMsa),
		[inputs],
	);
	const serverMsaMode = server.info?.msaMode;
	const serverEngines = server.info?.engines;
	const msaProblem = serverMsaProblem(model, serverMsaMode);
	const isSingleSequenceWarning =
		hasProteinWithoutCustomMsa &&
		MODEL_CATALOG[model].supportsMsa &&
		options.msaMode !== "server";

	const resetViewerAnnotations = useCallback(() => {
		setHiddenChains([]);
		setHighlight(null);
		setMeasurements([]);
		setOverlay(null);
	}, []);

	const loadModelsResult = useCallback(
		(
			nextModels: StructureModel[],
			nextProvenance: RunProvenance | null,
			runInfo: RunInfo | null,
			serverJobId: string | null = null,
		) => {
			setModels(nextModels);
			setActiveModelIndex(0);
			setProvenance(nextProvenance);
			setLastRun(runInfo);
			setActiveServerJobId(serverJobId);
			resetViewerAnnotations();
		},
		[resetViewerAnnotations],
	);

	const addDraft = useCallback(() => {
		if (draft.type !== "ligand" && draft.sequence.includes(">")) {
			const entries = parseFasta(draft.sequence);
			if (entries.length > 0) {
				setInputs((current) =>
					entries.reduce((acc, entry) => appendChain(acc, entry.type, entry.sequence), current),
				);
				if (entries[0].name && name === "protein") setName(entries[0].name.slice(0, MAX_JOB_NAME_LENGTH));
				setDraft((current) => ({ ...current, sequence: "" }));
				setError("");
				return true;
			}
		}
		const sequence = cleanSequence(draft.sequence, draft.type, draft.ligandFormat);
		if (sequence === "") return false;
		if (invalidResidues(draft.type, sequence, draft.ligandFormat).length > 0) return false;
		setInputs((current) =>
			appendChain(
				current,
				draft.type,
				sequence,
				draft.type === "ligand" ? { ligandFormat: draft.ligandFormat } : {},
			),
		);
		setDraft((current) => ({ ...current, sequence: "" }));
		setError("");
		return true;
	}, [draft, name]);

	const addLigandPreset = useCallback((value: string, ligandFormat: LigandFormat, label?: string) => {
		setInputs((current) => appendChain(current, "ligand", value, { ligandFormat }));
		if (label && name === "protein") setName(label.slice(0, MAX_JOB_NAME_LENGTH));
		setError("");
	}, [name]);

	const updateChain = useCallback(
		(
			index: number,
			patch: Partial<
				Pick<
					PredictionInput,
					"type" | "sequence" | "copies" | "cyclic" | "ligandFormat" | "predictAffinity" | "modifications" | "customMsa"
				>
			>,
		) => {
			setInputs((current) =>
				relabelChains(
					current.map((input, i) => {
						if (i !== index) return input;
						const type = patch.type ?? input.type;
						const ligandFormat = patch.ligandFormat ?? input.ligandFormat ?? "smiles";
						const sequence =
							patch.sequence === undefined
								? input.sequence
								: cleanSequence(patch.sequence, type, ligandFormat);
						const extras: MakeInputExtras = {
							copies: patch.copies !== undefined ? patch.copies : input.copies,
							cyclic: patch.cyclic !== undefined ? patch.cyclic : input.cyclic,
							ligandFormat,
							predictAffinity:
								patch.predictAffinity !== undefined ? patch.predictAffinity : input.predictAffinity,
							modifications:
								patch.modifications !== undefined ? patch.modifications : input.modifications,
							customMsa:
								"customMsa" in patch ? (patch.customMsa as CustomMsa | undefined) : input.customMsa,
						};
						return makeInput(type, sequence, input.id, extras);
					}),
				),
			);
		},
		[],
	);

	const addModification = useCallback(
		(chainIndex: number, mod: ResidueModification) => {
			setInputs((current) =>
				current.map((input, i) => {
					if (i !== chainIndex || input.type === "ligand") return input;
					const existing = (input.modifications ?? []).filter((m) => m.position !== mod.position);
					return { ...input, modifications: [...existing, mod].sort((a, b) => a.position - b.position) };
				}),
			);
		},
		[],
	);

	const removeModification = useCallback((chainIndex: number, position: number) => {
		setInputs((current) =>
			current.map((input, i) => {
				if (i !== chainIndex) return input;
				const next = (input.modifications ?? []).filter((m) => m.position !== position);
				return { ...input, modifications: next.length > 0 ? next : undefined };
			}),
		);
	}, []);

	const removeChain = useCallback((index: number) => {
		setInputs((current) => relabelChains(current.filter((_, i) => i !== index)));
	}, []);

	const clearChains = useCallback(() => {
		setInputs([]);
		setConstraints([]);
		setTemplates([]);
		setError("");
	}, []);

	const addExample = useCallback((example: { name: string; sequence: string }) => {
		setInputs((current) => appendChain(current, "protein", example.sequence));
		setName(example.name.slice(0, MAX_JOB_NAME_LENGTH));
		setError("");
	}, []);

	const addUniprotEntry = useCallback((entry: UniprotEntry) => {
		setInputs((current) => appendChain(current, "protein", cleanSequence(entry.sequence)));
		setName(uniprotEntryTitle(entry).slice(0, MAX_JOB_NAME_LENGTH));
		setSearchOpen(false);
		setError("");
	}, []);

	const importFastaText = useCallback((text: string, fallbackName?: string) => {
		const entries = parseFasta(text);
		if (entries.length === 0) {
			setError("No valid sequences found in that FASTA input.");
			return false;
		}
		setInputs((current) =>
			relabelChains(entries.reduce((acc, entry) => appendChain(acc, entry.type, entry.sequence), current)),
		);
		const title = fallbackName || entries[0].name;
		if (title) setName(title.slice(0, MAX_JOB_NAME_LENGTH));
		setNotice(`Imported ${entries.length} chain${entries.length === 1 ? "" : "s"} from FASTA.`);
		setError("");
		return true;
	}, []);

	const importBoltzYamlText = useCallback((text: string, fallbackName?: string) => {
		const parsed = parseBoltzYaml(text);
		if (parsed.chains.length === 0) {
			setError("No chains found in that Boltz YAML file.");
			return false;
		}
		const rebuilt = relabelChains(
			parsed.chains.map((c) =>
				makeInput(c.type, c.sequence, c.id, {
					copies: c.copies,
					cyclic: c.cyclic,
					ligandFormat: c.ligandFormat,
					predictAffinity: c.predictAffinity,
					modifications: c.modifications,
				}),
			),
		);
		setInputs(rebuilt);
		setConstraints(parsed.constraints);
		if (fallbackName) setName(fallbackName.slice(0, MAX_JOB_NAME_LENGTH));
		setNotice(`Imported ${rebuilt.length} entit${rebuilt.length === 1 ? "y" : "ies"} from Boltz YAML.`);
		setError("");
		return true;
	}, []);

	const loadFromPdbId = useCallback(async (pdbId: string) => {
		setError("");
		try {
			const entry = await fetchPdbEntry(pdbId);
			const next = relabelChains(
				entry.entities.reduce<PredictionInput[]>(
					(acc, ent) => appendChain(acc, ent.type, ent.sequence, { copies: ent.copies }),
					[],
				),
			);
			setInputs(next);
			setName(`${entry.id} - ${entry.title}`.slice(0, MAX_JOB_NAME_LENGTH));
			setNotice(
				`Loaded PDB ${entry.id} (${entry.entities.length} polymer entit${entry.entities.length === 1 ? "y" : "ies"}${entry.resolution ? `, ${entry.resolution.toFixed(2)} Å` : ""}).`,
			);
			return true;
		} catch (err) {
			setError(errorMessage(err));
			return false;
		}
	}, []);

	const screeningInputs = server.info?.screeningInputs;
	const selectedChains = useMemo(() => inputs.filter((input) => input.sequence !== ""), [inputs]);
	const screeningProblem = screeningInputProblem(screeningInputs, selectedChains.length ? selectedChains : [draft]);
	const readyChains = useCallback(() => {
		const problem = checkChains(selectedChains) ?? screeningProblem;
		if (problem) {
			setError(problem);
			return null;
		}
		return selectedChains;
	}, [selectedChains, screeningProblem]);

	const orgServerId = server.orgServerId;
	const instanceId = server.info?.instanceId;
	const hasProvider = server.info?.screening === "provider";
	const jobConnection = useCallback(async (engine: LocalEngine) => {
		if (!connection) throw new Error("Connect a fold-server first.");
		if (!hasProvider) throw new Error(NO_SCREENING_PROVIDER);
		const result = await authorizeJob(orgServerId ?? undefined, instanceId, engine);
		if (!result.ok) throw new Error(result.message);
		if (result.value && result.value.url !== connection.url) throw new Error("Server changed. Reconnect before submitting.");
		return result.value ?? connection;
	}, [connection, orgServerId, instanceId, hasProvider]);

	const runServerAction = useCallback(
		async (errorPrefix: string, action: (conn: NonNullable<typeof connection>) => Promise<void>) => {
			if (!connection) return;
			setServerBusy(true);
			try {
				await action(connection);
			} catch (err) {
				setError(`${errorPrefix} ${errorMessage(err)}`);
			} finally {
				setServerBusy(false);
			}
		},
		[connection],
	);

	const queueChains = useCallback(
		async (chains: PredictionInput[]) => {
			if (!connection) return false;
			const compatibility = validateChainsForModel(model, chains);
			if (compatibility) {
				setError(compatibility);
				return false;
			}
			const engineError = serverEngineError(model, serverEngines);
			if (engineError) {
				setError(engineError);
				return false;
			}
			try {
				const jobOptions = toServerOptions(options, model, serverMsaMode);
				const job = await createJob(await jobConnection(model), {
					name: jobName(name),
					model,
					chains: toJobChains(relabelChains(chains)),
					options: jobOptions,
					...(constraints.length > 0 ? { constraints } : {}),
					...(templates.length > 0 ? { templates } : {}),
				});
				const ahead = job.position ?? 0;
				setNotice(
					`Queued "${job.name}" (${MODEL_LABELS[model]}) on your fold server${ahead > 0 ? ` behind ${ahead} other job${ahead === 1 ? "" : "s"}` : ""}. Open Jobs to check on it or edit it.`,
				);
				refreshServer();
				return true;
			} catch (err) {
				setError(`Oops! Your fold server could not queue it either. ${errorMessage(err)}`);
				return false;
			}
		},
		[connection, model, name, options, constraints, templates, refreshServer, serverEngines, serverMsaMode, jobConnection],
	);

	const submitBatchJobs = useCallback(
		async (jobs: BatchJobSpec[]) => {
			if (!connection) {
				setError("Connect your fold server (Settings > Fold servers) to queue batch screening jobs.");
				return false;
			}
			const problem = serverEngineError(model, serverEngines)
				|| screeningInputProblem(screeningInputs, jobs.flatMap((job) => job.chains));
			if (problem) {
				setError(problem);
				return false;
			}
			setServerBusy(true);
			setError("");
			let queued = 0;
			try {
				for (const spec of jobs) {
					const jobOptions = toServerOptions(options, model, serverMsaMode);
					await createJob(await jobConnection(model), {
						name: jobName(spec.name),
						model,
						chains: spec.chains,
						options: jobOptions,
					});
					queued++;
				}
				setNotice(`Queued ${queued} batch job${queued === 1 ? "" : "s"} (${MODEL_LABELS[model]}) on your fold server.`);
				refreshServer();
				setBatchOpen(false);
				return true;
			} catch (err) {
				setError(`Queued ${queued}/${jobs.length} jobs before an error: ${errorMessage(err)}`);
				refreshServer();
				return false;
			} finally {
				setServerBusy(false);
			}
		},
		[connection, model, options, refreshServer, serverEngines, serverMsaMode, jobConnection, screeningInputs],
	);

	const queueCurrent = useCallback(async () => {
		const chains = readyChains();
		if (!chains) return;
		setError("");
		setNotice("");
		if (!connection) {
			setError("Connect a fold-server in Settings > Fold servers to run predictions.");
			return;
		}
		setServerBusy(true);
		await queueChains(chains);
		setServerBusy(false);
	}, [readyChains, connection, queueChains]);

	const predict = queueCurrent;

	const editJob = useCallback(
		(job: Job) => {
			setInputs(
				relabelChains(
					job.chains.map((chain) =>
						makeInput(chain.type, chain.sequence, chain.id, {
							copies: chain.copies,
							cyclic: chain.cyclic,
							ligandFormat: chain.ligandFormat,
							predictAffinity: chain.predictAffinity,
							modifications: chain.modifications,
							customMsa: chain.customMsa,
						}),
					),
				),
			);
			setName(job.name);
			setModel(job.model ?? "boltz2");
			setOptions((prev) => ({ ...prev, ...job.options, msaMode: job.options?.msaMode === "server" ? "server" : "single" }));
			setConstraints(job.constraints ?? []);
			setTemplates(job.templates ?? []);
			if (connection) setEditing({ job, serverUrl: connection.url });
			setServerOpen(false);
			setError("");
			setNotice("");
		},
		[connection],
	);

	const cancelEdit = useCallback(() => setEditing(null), []);

	const saveJob = useCallback(async () => {
		if (!editingJob) return;
		const engineError = serverEngineError(model, serverEngines);
		if (engineError) {
			setError(engineError);
			return;
		}
		const chains = readyChains();
		if (!chains) return;
		await runServerAction("Oops! Could not save the job.", async () => {
			const jobOptions = toServerOptions(options, model, serverMsaMode);
			const job = await updateJob(await jobConnection(model), editingJob.id, {
				name: jobName(name),
				model,
				chains: toJobChains(relabelChains(chains)),
				options: jobOptions,
				constraints,
				templates,
			});
			setEditing(null);
			setNotice(`Saved your changes to "${job.name}". ${job.status === "queued" ? "It is back in the queue." : ""}`.trim());
			refreshServer();
		});
	}, [editingJob, readyChains, name, model, options, constraints, templates, refreshServer, serverEngines, serverMsaMode, jobConnection, runServerAction]);

	const openJob = useCallback(
		async (job: Job) => {
			await runServerAction("Oops! Could not load the structure.", async (conn) => {
				const result = await getJobStructure(conn, job.id);
				const resultFormat = result.format ?? "cif";
				const jobModel = result.provenance?.model ?? job.model ?? "boltz2";
				const nextModels: StructureModel[] =
					result.models && result.models.length > 0
						? result.models
						: [{ index: 0, text: result.text, format: resultFormat, confidence: result.confidence }];
				const took =
					job.startedAt && job.finishedAt ? Date.parse(job.finishedAt) - Date.parse(job.startedAt) : 0;
				setName(job.name);
				loadModelsResult(
					nextModels,
					result.provenance ?? {
						model: jobModel,
						backend: "fold-server",
						timestamp: job.finishedAt ?? job.updatedAt,
						durationMs: took,
						msaMode: job.options?.msaMode ?? "single",
						options: job.options,
						yaml: result.yaml,
					},
					{ durationMs: took, model: jobModel },
					job.id,
				);
				setServerOpen(false);
				void checkForSiteUpdate();
			});
		},
		[loadModelsResult, checkForSiteUpdate, runServerAction],
	);

	const openHistoryRun = useCallback(
		(record: LocalRunRecord) => {
			setName(record.name);
			loadModelsResult(
				record.models,
				record.provenance,
				{
					durationMs: record.provenance.durationMs ?? 0,
					model: record.provenance.model,
				},
				null,
			);
			setServerOpen(false);
		},
		[loadModelsResult],
	);

	const removeHistoryRun = useCallback((id: string) => {
		const current = loadRunHistory();
		if (!current.some((item) => item.id === id)) {
			if (!historyReadable()) return false;
			notifyHistory(current);
			return true;
		}
		const remaining = deleteRunHistory(current, id);
		if (remaining === current) return false;
		notifyHistory(remaining);
		return true;
	}, []);

	const cancelServerJob = useCallback(
		(job: Job) =>
			runServerAction("Oops! Could not cancel the job.", async (conn) => {
				await cancelJob(conn, job.id);
				await refreshServer();
			}),
		[refreshServer, runServerAction],
	);

	const retryServerJob = useCallback(
		(job: Job) =>
			runServerAction("Oops! Could not retry the job.", async () => {
				const inputProblem = screeningInputProblem(screeningInputs, job.chains);
				if (inputProblem) throw new Error(inputProblem);
				if (job.options?.msaMode === "server") {
					const problem = serverMsaProblem(job.model ?? "boltz2", serverMsaMode);
					if (problem) throw new Error(problem + " Edit the job before retrying.");
				}
				await retryJob(await jobConnection(job.model ?? "boltz2"), job.id);
				await refreshServer();
			}),
		[refreshServer, serverMsaMode, jobConnection, runServerAction, screeningInputs],
	);

	const removeJob = useCallback(
		(job: Job) =>
			runServerAction("Oops! Could not delete the job.", async (conn) => {
				await deleteJob(conn, job.id);
				setEditing((current) => (current?.job.id === job.id ? null : current));
				await refreshServer();
			}),
		[refreshServer, runServerAction],
	);

	const toggleChainVisibility = useCallback((chain: string) => {
		setHiddenChains((prev) => (prev.includes(chain) ? prev.filter((c) => c !== chain) : [...prev, chain]));
	}, []);

	const addMeasurement = useCallback((m: DistanceMeasurement) => {
		setMeasurements((prev) => [...prev, m]);
	}, []);

	const clearMeasurements = useCallback(() => setMeasurements([]), []);

	const alignAgainstStructure = useCallback(
		(reference: { label: string; text: string; format: "pdb" | "cif" }) => {
			if (!structure) {
				setError("Predict or load a structure first before running alignment.");
				return;
			}
			try {
				const res = alignStructures(reference, structure);
				setOverlay({
					label: reference.label,
					text: res.transformedText,
					format: res.format,
					rmsd: res.rmsd,
					tmScore: res.tmScore,
				});
				setError("");
			} catch (err) {
				setError(errorMessage(err));
			}
		},
		[structure],
	);

	const alignAgainstPdbId = useCallback(
		async (pdbId: string) => {
			if (!structure) return false;
			setError("");
			try {
				const ref = await fetchPdbStructure(pdbId);
				alignAgainstStructure({ label: `PDB ${ref.id}`, text: ref.text, format: ref.format });
				return true;
			} catch (err) {
				setError(errorMessage(err));
				return false;
			}
		},
		[structure, alignAgainstStructure],
	);

	const onViewer = useCallback((viewer: Mol3DViewer | undefined) => {
		viewerRef.current = viewer;
		setHasViewer(viewer !== undefined);
	}, []);

	const downloadPng = useCallback(() => {
		if (!viewerRef.current) return;
		download(viewerRef.current.pngURI(), `${fileSafeName(name)}.png`);
	}, [name]);

	const downloadStructure = useCallback(() => {
		if (structure === null) return;
		const type = structure.format === "cif" ? "chemical/x-mmcif" : "chemical/x-pdb";
		downloadBlob(new Blob([structure.text], { type }), `${fileSafeName(name)}.${structure.format}`);
	}, [structure, name]);

	const downloadBundle = useCallback(async () => {
		if (activeServerJobId && connection) {
			try {
				const blob = await downloadJobArchive(connection, activeServerJobId);
				downloadBlob(blob, `${fileSafeName(name)}.zip`);
				return;
			} catch {}
		}
		if (models.length === 0) return;
		const yaml =
			provenance?.yaml ??
			(inputs.length > 0
				? exportBoltzYaml({ chains: relabelChains(inputs), msaServer: options.msaMode === "server", constraints })
				: undefined);
		const bytes = buildResultBundle({ name, models, yaml, provenance: provenance ?? undefined });
		const copy = new Uint8Array(bytes.byteLength);
		copy.set(bytes);
		downloadBlob(new Blob([copy], { type: "application/zip" }), `${fileSafeName(name)}_bundle.zip`);
	}, [activeServerJobId, connection, models, name, provenance, inputs, options.msaMode, constraints]);

	const exportYaml = useCallback(() => {
		if (inputs.length === 0) return;
		const yaml = exportBoltzYaml({
			chains: relabelChains(inputs),
			msaServer: options.msaMode === "server",
			constraints,
		});
		downloadBlob(new Blob([yaml], { type: "text/yaml" }), `${fileSafeName(name)}.yaml`);
	}, [inputs, options.msaMode, constraints, name]);

	const loadDesignedStructure = useCallback(
		(designed: Structure, title?: string) => {
			if (title) setName(title.slice(0, MAX_JOB_NAME_LENGTH));
			loadModelsResult([{ index: 0, text: designed.text, format: designed.format }], null, null, null);
			setError("");
		},
		[loadModelsResult],
	);

	const loadDesignedSequence = useCallback((sequence: string, title?: string) => {
		const parts = sequence
			.split(/[:/]/)
			.map((s) => cleanSequence(s, "protein"))
			.filter((s) => s.length >= MIN_SEQUENCE_LENGTH);
		if (parts.length === 0) return;
		setInputs(
			relabelChains(
				parts.reduce<PredictionInput[]>((acc, seq) => appendChain(acc, "protein", seq), []),
			),
		);
		if (title) setName(title.slice(0, MAX_JOB_NAME_LENGTH));
		setNotice(`Loaded ${parts.length} designed protein chain${parts.length === 1 ? "" : "s"} into the editor.`);
		setError("");
	}, []);

	const exportServerJobsCsv = useCallback(() => {
		const rows: MetricsCsvRow[] = server.jobs.map((job) => ({
			name: job.name,
			status: job.status,
			model: job.model ?? "boltz2",
			chains: totalChainCopies(job.chains),
			residues: jobResidues(job),
			meanPlddt: job.summary?.meanPlddt,
			ptm: job.summary?.ptm,
			iptm: job.summary?.iptm,
			ligandIptm: job.summary?.ligandIptm,
			confidenceScore: job.summary?.confidenceScore,
			affinityPred: job.summary?.affinityPred,
			binderProb: job.summary?.binderProb,
			durationSec:
				job.startedAt && job.finishedAt ? (Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000 : undefined,
			owner: job.owner,
			createdAt: job.createdAt,
		}));
		const csv = jobsToMetricsCsv(rows);
		downloadBlob(new Blob([csv], { type: "text/csv" }), "fold-server-metrics.csv");
	}, [server.jobs]);

	const structureExtension = structure?.format ?? MODEL_CATALOG[model].defaultFormat;

	return {
		inputs,
		draft,
		setDraft,
		draftInvalid,
		options,
		setOptions,
		constraints,
		setConstraints,
		templates,
		setTemplates,
		error,
		setError,
		structure,
		models,
		activeModelIndex,
		setActiveModelIndex,
		confidence,
		provenance,
		parsedResidues,
		residueSummary,
		structureExtension,
		model,
		setModel,
		name,
		setName,
		searchOpen,
		setSearchOpen,
		advancedOpen,
		setAdvancedOpen,
		batchOpen,
		setBatchOpen,
		designOpen,
		setDesignOpen,
		loadDesignedStructure,
		loadDesignedSequence,
		viewerStyle,
		setViewerStyle,
		hiddenChains,
		toggleChainVisibility,
		highlight,
		setHighlight,
		measureMode,
		setMeasureMode,
		measurements,
		addMeasurement,
		clearMeasurements,
		overlay,
		setOverlay,
		alignAgainstStructure,
		alignAgainstPdbId,
		lastRun,
		hasViewer,
		totalResidues,
		totalChains,
		msaProblem,
		screeningProblem,
		msaHost: server.info?.msaHost,
		isSingleSequenceWarning,
		history,
		site,
		openHistoryRun,
		removeHistoryRun,
		addDraft,
		addLigandPreset,
		updateChain,
		addModification,
		removeModification,
		removeChain,
		clearChains,
		addUniprotEntry,
		addExample,
		importFastaText,
		importBoltzYamlText,
		loadFromPdbId,
		predict,
		submitBatchJobs,
		server,
		notice,
		setNotice,
		serverOpen,
		setServerOpen,
		serverBusy,
		editingJob,
		queueCurrent,
		editJob,
		cancelEdit,
		saveJob,
		openJob,
		cancelServerJob,
		retryServerJob,
		removeJob,
		onViewer,
		downloadPng,
		downloadStructure,
		downloadBundle,
		exportYaml,
		exportServerJobsCsv,
	};
}

/** Everything the views get from {@link usePredictor}. */
export type Predictor = ReturnType<typeof usePredictor>;
