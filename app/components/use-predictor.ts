"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Model, Structure, predictStructure } from "@/utils/actions";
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
import { parseResidues, summarizeResidues } from "@/utils/confidence";
import {
	API_MAX_CHAIN_LENGTH,
	API_MAX_CHAINS,
	Job,
	JobChain,
	MAX_JOB_CHAINS,
	MAX_JOB_NAME_LENGTH,
	exceedsApiLimits,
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
	appendRunHistory,
	deleteRunHistory,
	historyReadable,
	loadRunHistory,
	summarizeConfidence,
} from "@/utils/history";
import {
	LocalEngine,
	MODEL_CATALOG,
	MODEL_LABELS,
	isCloudModel,
	isLocalEngine,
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
import { useLocalOnly } from "./use-local-only";
import { useSiteVersion } from "./use-site-version";

/** The sequence being typed into the "add chain" row. */
export type Draft = {
	/** Molecule type of the new chain. */
	type: MoleculeType;
	/** Raw text typed so far. */
	sequence: string;
	/** Ligand format when `type === "ligand"`. */
	ligandFormat: LigandFormat;
};

/** Outcome of the last successful prediction. */
export type RunInfo = {
	/** How long the request took, in milliseconds. */
	durationMs: number;
	/** Number of chains sent. */
	chains: number;
	/** Model that made the prediction. */
	model: Model;
};

export { MODEL_LABELS };

function toJobChains(inputs: PredictionInput[]): JobChain[] {
	return relabelChains(inputs).map((input) => ({
		id: input.id,
		type: input.type,
		sequence: input.sequence,
		...(input.copies && input.copies > 1 ? { copies: input.copies } : {}),
		...(input.cyclic ? { cyclic: true } : {}),
		...(input.type === "ligand" ? { ligandFormat: input.ligandFormat ?? "smiles" } : {}),
		...(input.type === "ligand" && input.predictAffinity ? { predictAffinity: true } : {}),
		...(input.modifications && input.modifications.length > 0 ? { modifications: input.modifications } : {}),
		...(input.customMsa ? { customMsa: input.customMsa } : {}),
	}));
}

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

	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [models, setModels] = useState<StructureModel[]>([]);
	const [activeModelIndex, setActiveModelIndex] = useState(0);
	const [provenance, setProvenance] = useState<RunProvenance | null>(null);
	const [activeServerJobId, setActiveServerJobId] = useState<string | null>(null);

	const [model, setModel] = useState<Model>("boltz2");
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
	const runTokenRef = useRef(0);

	const server = useFoldServer();
	const site = useSiteVersion();
	const checkForSiteUpdate = site.checkForUpdate;
	const [localOnly, setLocalOnly] = useLocalOnly();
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
	const isSingleSequenceWarning =
		hasProteinWithoutCustomMsa &&
		MODEL_CATALOG[model].supportsMsa &&
		options.msaMode !== "server" &&
		options.msaMode !== "nvidia" &&
		!(localOnly && connection && server.info?.msaMode && server.info.msaMode !== "none");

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
			runInfo: RunInfo,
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
		// If user pasted multi-FASTA into the draft box for a polymer, import all entries automatically!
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

	const readyChains = useCallback(() => {
		const chains = inputs.filter((input) => input.sequence !== "");
		const problem = checkChains(chains);
		if (problem) {
			setError(problem);
			return null;
		}
		return chains;
	}, [inputs]);

	const queueChains = useCallback(
		async (chains: PredictionInput[], reason: string, engineOverride?: LocalEngine) => {
			if (!connection) return false;
			const targetEngine: LocalEngine = engineOverride ?? (isLocalEngine(model) ? model : "boltz2");
			const compatibility = validateChainsForModel(targetEngine, chains);
			if (compatibility) {
				setError(`${reason}${compatibility}`);
				return false;
			}
			const engineError = serverEngineError(targetEngine, server.info?.engines);
			if (engineError) {
				setError(reason + engineError);
				return false;
			}
			try {
				const job = await createJob(connection, {
					name: jobName(name),
					model: targetEngine,
					chains: toJobChains(chains),
					options: toServerOptions(options),
					...(constraints.length > 0 ? { constraints } : {}),
					...(templates.length > 0 ? { templates } : {}),
				});
				const ahead = job.position ?? 0;
				setNotice(
					`${reason}Queued "${job.name}" (${MODEL_LABELS[targetEngine]}) on your fold server${ahead > 0 ? ` behind ${ahead} other job${ahead === 1 ? "" : "s"}` : ""}. Open Jobs to check on it or edit it.`,
				);
				refreshServer();
				return true;
			} catch (err) {
				setError(`Oops! ${reason}Your fold server could not queue it either. ${errorMessage(err)}`);
				return false;
			}
		},
		[connection, model, name, options, constraints, templates, refreshServer, server.info?.engines],
	);

	const submitBatchJobs = useCallback(
		async (jobs: BatchJobSpec[]) => {
			if (!connection) {
				setError("Connect your fold server (Settings > Fold servers) to queue batch screening jobs.");
				return false;
			}
			const targetEngine: LocalEngine = isLocalEngine(model) ? model : "boltz2";
			const engineError = serverEngineError(targetEngine, server.info?.engines);
			if (engineError) {
				setError(engineError);
				return false;
			}
			setServerBusy(true);
			setError("");
			let queued = 0;
			try {
				for (const spec of jobs) {
					await createJob(connection, {
						name: jobName(spec.name),
						model: targetEngine,
						chains: spec.chains,
						options: toServerOptions(options),
					});
					queued++;
				}
				setNotice(`Queued ${queued} batch job${queued === 1 ? "" : "s"} (${MODEL_LABELS[targetEngine]}) on your fold server.`);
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
		[connection, model, options, refreshServer, server.info?.engines],
	);

	const cancelCloudPrediction = useCallback(() => {
		runTokenRef.current += 1;
		setLoading(false);
		setNotice("Cancelled waiting for the cloud prediction.");
	}, []);

	const predict = useCallback(async () => {
		const chains = readyChains();
		if (!chains) return;
		setError("");
		setNotice("");

		const modelCompatibility = validateChainsForModel(model, chains);
		if (modelCompatibility) {
			setError(modelCompatibility);
			return;
		}

		if (localOnly) {
			if (!connection) {
				setError("Private / Local-only mode is enabled, but no fold server is connected. Connect your fold server or turn off Local-only mode.");
				return;
			}
			if (!isLocalEngine(model)) {
				setError(`${MODEL_LABELS[model]} runs only on NVIDIA Cloud. Pick a local fold-server model (such as Boltz-2, Boltz-1, Chai-1, Protenix, OpenFold3, ESMFold, or AlphaFold3) or turn off Private mode.`);
				return;
			}
			setServerBusy(true);
			await queueChains(chains, "Private mode: ", model);
			setServerBusy(false);
			return;
		}

		if (!isCloudModel(model)) {
			if (!connection) {
				setError(`${MODEL_LABELS[model]} runs on your local fold-server. Connect a fold-server in Settings > Fold servers to queue it.`);
				return;
			}
			setServerBusy(true);
			await queueChains(chains, "", model);
			setServerBusy(false);
			return;
		}

		const token = ++runTokenRef.current;
		setLoading(true);
		const started = performance.now();
		const fallBack = async (reason: string, noServerError: string, engine: LocalEngine = isLocalEngine(model) ? model : "boltz2") => {
			if (connection) await queueChains(chains, reason, engine);
			else setError(noServerError);
		};
		try {
			if (templates.length > 0) {
				const reason = "Structural templates are only supported by local Boltz-2 on your fold server. ";
				await fallBack(reason, `${reason}Connect your own fold server in Settings to queue it there.`, "boltz2");
				return;
			}
			if (exceedsApiLimits(chains)) {
				const reason = `This is too big for NVIDIA's API (at most ${API_MAX_CHAINS} chains of ${API_MAX_CHAIN_LENGTH} residues). `;
				await fallBack(reason, `${reason}Connect your own fold server in Settings to queue it there.`);
				return;
			}
			const result = await predictStructure(
				model,
				relabelChains(chains),
				options,
				constraints.length > 0 ? constraints : undefined,
			);
			if (runTokenRef.current !== token) return;
			if (result.ok) {
				const durationMs = performance.now() - started;
				const nextModels: StructureModel[] =
					result.models && result.models.length > 0
						? result.models
						: [{ index: 0, text: result.structure.text, format: result.structure.format, confidence: result.confidence }];
				const nextProv: RunProvenance = result.provenance ?? {
					model,
					backend: "nvidia-cloud",
					timestamp: new Date().toISOString(),
					durationMs,
					msaMode: options.msaMode ?? "single",
					options,
				};
				loadModelsResult(nextModels, nextProv, { durationMs, chains: totalChainCopies(chains), model }, null);
				const record: LocalRunRecord = {
					id: `run-${Date.now()}`,
					name: jobName(name),
					chains: totalChainCopies(chains),
					residues: chains.reduce(
						(sum, c) => sum + (c.type === "ligand" ? 0 : c.sequence.length * Math.max(1, c.copies ?? 1)),
						0,
					),
					models: nextModels,
					provenance: nextProv,
					summary: summarizeConfidence(nextModels[0]?.confidence),
				};
				const saved = appendRunHistory(loadRunHistory(), record);
				if (saved.length) {
					notifyHistory(saved);
					void checkForSiteUpdate();
				} else setNotice("Browser history could not save this result. Download it before leaving the page.");
			} else {
				await fallBack(
					`NVIDIA's API could not predict it: ${result.message} `,
					`Oops! The structure could not be predicted. ${result.message}`,
				);
			}
		} catch {
			if (runTokenRef.current !== token) return;
			await fallBack(
				"NVIDIA's API did not answer. ",
				"Oops! The service could not predict the structure. It might be too long or invalid, or it could be a one off error, so please try again.",
			);
		} finally {
			if (runTokenRef.current === token) setLoading(false);
		}
	}, [
		readyChains,
		localOnly,
		connection,
		queueChains,
		templates.length,
		model,
		options,
		constraints,
		loadModelsResult,
		checkForSiteUpdate,
		name,
	]);

	const queueCurrent = useCallback(async () => {
		const chains = readyChains();
		if (!chains) return;
		setServerBusy(true);
		setNotice("");
		await queueChains(chains, "");
		setServerBusy(false);
	}, [readyChains, queueChains]);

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
			if (job.options) setOptions((prev) => ({ ...prev, ...job.options }));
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
		if (!connection || !editingJob) return;
		const engineError = serverEngineError(model, server.info?.engines);
		if (engineError) {
			setError(engineError);
			return;
		}
		const chains = readyChains();
		if (!chains) return;
		setServerBusy(true);
		try {
			const job = await updateJob(connection, editingJob.id, {
				name: jobName(name),
				...(isLocalEngine(model) ? { model } : {}),
				chains: toJobChains(chains),
				options: toServerOptions(options),
				constraints,
				templates,
			});
			setEditing(null);
			setNotice(`Saved your changes to "${job.name}". ${job.status === "queued" ? "It is back in the queue." : ""}`.trim());
			refreshServer();
		} catch (err) {
			setError(`Oops! Could not save the job. ${errorMessage(err)}`);
		} finally {
			setServerBusy(false);
		}
	}, [connection, editingJob, readyChains, name, model, options, constraints, templates, refreshServer, server.info?.engines]);

	const openJob = useCallback(
		async (job: Job) => {
			if (!connection) return;
			setServerBusy(true);
			try {
				const result = await getJobStructure(connection, job.id);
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
					{ durationMs: took, chains: totalChainCopies(job.chains), model: jobModel },
					job.id,
				);
				setServerOpen(false);
			} catch (err) {
				setError(`Oops! Could not load the structure. ${errorMessage(err)}`);
			} finally {
				setServerBusy(false);
			}
		},
		[connection, loadModelsResult],
	);

	const openHistoryRun = useCallback(
		(record: LocalRunRecord) => {
			setName(record.name);
			loadModelsResult(
				record.models,
				record.provenance,
				{
					durationMs: record.provenance.durationMs ?? 0,
					chains: record.chains,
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
		async (job: Job) => {
			if (!connection) return;
			setServerBusy(true);
			try {
				await cancelJob(connection, job.id);
				await refreshServer();
			} catch (err) {
				setError(`Oops! Could not cancel the job. ${errorMessage(err)}`);
			} finally {
				setServerBusy(false);
			}
		},
		[connection, refreshServer],
	);

	const retryServerJob = useCallback(
		async (job: Job) => {
			if (!connection) return;
			setServerBusy(true);
			try {
				await retryJob(connection, job.id);
				await refreshServer();
			} catch (err) {
				setError(`Oops! Could not retry the job. ${errorMessage(err)}`);
			} finally {
				setServerBusy(false);
			}
		},
		[connection, refreshServer],
	);

	const removeJob = useCallback(
		async (job: Job) => {
			if (!connection) return;
			setServerBusy(true);
			try {
				await deleteJob(connection, job.id);
				setEditing((current) => (current?.job.id === job.id ? null : current));
				await refreshServer();
			} catch (err) {
				setError(`Oops! Could not delete the job. ${errorMessage(err)}`);
			} finally {
				setServerBusy(false);
			}
		},
		[connection, refreshServer],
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
				? exportBoltzYaml({ chains: relabelChains(inputs), msaServer: options.msaMode === "server" || options.msaMode === "nvidia", constraints })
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
			msaServer: options.msaMode === "server" || options.msaMode === "nvidia",
			constraints,
		});
		downloadBlob(new Blob([yaml], { type: "text/yaml" }), `${fileSafeName(name)}.yaml`);
	}, [inputs, options.msaMode, constraints, name]);

	const loadDesignedStructure = useCallback(
		(designed: Structure, title?: string) => {
			if (title) setName(title.slice(0, MAX_JOB_NAME_LENGTH));
			setModels([{ index: 0, text: designed.text, format: designed.format }]);
			setActiveModelIndex(0);
			setProvenance(null);
			setLastRun(null);
			setActiveServerJobId(null);
			resetViewerAnnotations();
			setError("");
		},
		[resetViewerAnnotations],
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
			residues: job.chains.reduce(
				(sum, c) => sum + (c.type === "ligand" ? 0 : c.sequence.length * Math.max(1, c.copies ?? 1)),
				0,
			),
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
		loading,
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
		isSingleSequenceWarning,
		localOnly,
		setLocalOnly,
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
		cancelCloudPrediction,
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
