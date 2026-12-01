import {
	Constraint,
	LigandFormat,
	MoleculeType,
	PolymerType,
	PredictionInput,
	ResidueModification,
} from "./types";

/** One parsed sequence entry from a FASTA file. */
export type FastaEntry = {
	/** Header text after `>`, or a fallback label. */
	header: string;
	/** Short display name extracted from the header. */
	name: string;
	/** Auto-detected molecule type. */
	type: PolymerType;
	/** Cleaned upper-case sequence. */
	sequence: string;
};

/** One job definition parsed from a batch CSV or mutation scan. */
export type BatchJobSpec = {
	/** Job name. */
	name: string;
	/** Chains to fold together. */
	chains: {
		id: string;
		type: MoleculeType;
		sequence: string;
		copies?: number;
		cyclic?: boolean;
		ligandFormat?: LigandFormat;
		predictAffinity?: boolean;
		modifications?: ResidueModification[];
	}[];
};

/** Common ions, cofactors, and reference drug ligands for quick insertion. */
export const COMMON_LIGANDS: { label: string; value: string; format: LigandFormat; category: string }[] = [
	{ label: "Zinc ion (Zn²⁺)", value: "ZN", format: "ccd", category: "Ion" },
	{ label: "Magnesium ion (Mg²⁺)", value: "MG", format: "ccd", category: "Ion" },
	{ label: "Calcium ion (Ca²⁺)", value: "CA", format: "ccd", category: "Ion" },
	{ label: "Iron ion (Fe³⁺)", value: "FE", format: "ccd", category: "Ion" },
	{ label: "Manganese ion (Mn²⁺)", value: "MN", format: "ccd", category: "Ion" },
	{ label: "ATP", value: "ATP", format: "ccd", category: "Cofactor" },
	{ label: "ADP", value: "ADP", format: "ccd", category: "Cofactor" },
	{ label: "GTP", value: "GTP", format: "ccd", category: "Cofactor" },
	{ label: "GDP", value: "GDP", format: "ccd", category: "Cofactor" },
	{ label: "Heme (HEM)", value: "HEM", format: "ccd", category: "Cofactor" },
	{ label: "NAD⁺", value: "NAD", format: "ccd", category: "Cofactor" },
	{ label: "FAD", value: "FAD", format: "ccd", category: "Cofactor" },
	{ label: "SAM (S-adenosylmethionine)", value: "SAM", format: "ccd", category: "Cofactor" },
	{ label: "Aspirin (SMILES)", value: "CC(=O)Oc1ccccc1C(=O)O", format: "smiles", category: "Small molecule" },
	{ label: "Caffeine (SMILES)", value: "Cn1cnc2c1c(=O)n(c(=O)n2C)C", format: "smiles", category: "Small molecule" },
	{ label: "Imatinib (SMILES)", value: "Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1", format: "smiles", category: "Small molecule" },
];

/** Common post-translational modifications (PDB CCD codes). */
export const COMMON_MODIFICATIONS: { ccd: string; label: string; target: string }[] = [
	{ ccd: "SEP", label: "Phosphoserine (pSer)", target: "S" },
	{ ccd: "TPO", label: "Phosphothreonine (pThr)", target: "T" },
	{ ccd: "PTR", label: "Phosphotyrosine (pTyr)", target: "Y" },
	{ ccd: "MSE", label: "Selenomethionine", target: "M" },
	{ ccd: "ALY", label: "Acetyllysine (Ac-Lys)", target: "K" },
	{ ccd: "M3L", label: "Trimethyllysine (Kme3)", target: "K" },
	{ ccd: "NAG", label: "N-acetylglucosamine (Glycan)", target: "N" },
	{ ccd: "HYP", label: "Hydroxyproline", target: "P" },
];

/**
 * Heuristically detects whether a cleaned sequence is DNA, RNA, or protein.
 */
export function detectMoleculeType(sequence: string): PolymerType {
	const cleaned = sequence.replace(/\s+/g, "").toUpperCase();
	if (cleaned.length === 0) return "protein";
	if (/^[ACGUN]+$/.test(cleaned) && cleaned.includes("U") && !cleaned.includes("T")) {
		return "rna";
	}
	if (/^[ACGTN]+$/.test(cleaned) && cleaned.length >= 6) {
		return "dna";
	}
	return "protein";
}

function shortFastaName(header: string, fallbackIndex: number): string {
	const trimmed = header.trim();
	if (!trimmed) return `Chain_${fallbackIndex + 1}`;
	// Handle UniProt headers like `sp|P01308|INS_HUMAN Insulin OS=Homo sapiens`
	const spMatch = /^(?:sp|tr)\|([^|]+)\|(\S+)\s*(.*)$/.exec(trimmed);
	if (spMatch) {
		const desc = spMatch[3].split(/\s+OS=/)[0].trim();
		return desc ? `${desc} (${spMatch[1]})` : spMatch[2];
	}
	return trimmed.split(/\s+/)[0].slice(0, 80);
}

/**
 * Parses single- or multi-FASTA text into typed polymer entries.
 * Plain sequence text without a `>` header is returned as a single entry.
 */
export function parseFasta(text: string): FastaEntry[] {
	const lines = text.split(/\r?\n/);
	const entries: { header: string; seqParts: string[] }[] = [];
	let current: { header: string; seqParts: string[] } | null = null;

	for (const raw of lines) {
		const line = raw.trim();
		if (line === "" || line.startsWith(";")) continue;
		if (line.startsWith(">")) {
			current = { header: line.slice(1).trim(), seqParts: [] };
			entries.push(current);
		} else {
			if (!current) {
				current = { header: "", seqParts: [] };
				entries.push(current);
			}
			current.seqParts.push(line.replace(/\s+/g, "").toUpperCase());
		}
	}

	return entries
		.map((entry, idx) => {
			const sequence = entry.seqParts.join("");
			if (!sequence) return null;
			return {
				header: entry.header,
				name: shortFastaName(entry.header, idx),
				type: detectMoleculeType(sequence),
				sequence,
			};
		})
		.filter((e): e is FastaEntry => e !== null);
}

/**
 * Parses a point-mutation specification string such as `"A42G, K85E, A42G+K85E"`
 * against a wild-type sequence and returns batch job specs (wild-type + each mutant).
 */
export function parseMutationScan(params: {
	baseName: string;
	chains: BatchJobSpec["chains"];
	targetChainIndex: number;
	spec: string;
	includeWildType?: boolean;
}): { ok: true; jobs: BatchJobSpec[] } | { ok: false; message: string } {
	const target = params.chains[params.targetChainIndex];
	if (!target || target.type === "ligand") {
		return { ok: false, message: "Choose a protein, DNA, or RNA chain to mutate." };
	}
	const tokens = params.spec
		.split(/[\n,;]+/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (tokens.length === 0) {
		return { ok: false, message: "Enter at least one mutation (for example: A42G, K85E)." };
	}

	const jobs: BatchJobSpec[] = [];
	if (params.includeWildType) {
		jobs.push({ name: `${params.baseName} WT`, chains: params.chains.map((c) => ({ ...c })) });
	}

	const wt = target.sequence;
	for (const token of tokens) {
		const parts = token.split(/[+/]/).map((p) => p.trim()).filter(Boolean);
		const seqChars = wt.split("");
		for (const mut of parts) {
			const match = /^([A-Za-z])(\d+)([A-Za-z])$/.exec(mut);
			if (!match) {
				return { ok: false, message: `Invalid mutation "${mut}". Use format like A42G (wild-type, 1-based position, mutant).` };
			}
			const from = match[1].toUpperCase();
			const pos = Number.parseInt(match[2], 10);
			const to = match[3].toUpperCase();
			if (pos < 1 || pos > wt.length) {
				return { ok: false, message: `Mutation "${mut}" position ${pos} is outside chain ${target.id} (length ${wt.length}).` };
			}
			if (wt[pos - 1] !== from) {
				return {
					ok: false,
					message: `Mutation "${mut}" expects ${from} at position ${pos}, but chain ${target.id} has ${wt[pos - 1]}.`,
				};
			}
			seqChars[pos - 1] = to;
		}
		const mutatedChains = params.chains.map((c, idx) =>
			idx === params.targetChainIndex ? { ...c, sequence: seqChars.join("") } : { ...c },
		);
		jobs.push({ name: `${params.baseName} ${token}`.slice(0, 100), chains: mutatedChains });
	}

	return { ok: true, jobs };
}

/** Splits a single CSV line handling quoted fields and escaped quotes. */
function splitCsvLine(line: string): string[] {
	const out: string[] = [];
	let cur = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (inQuotes) {
			if (ch === '"' && line[i + 1] === '"') {
				cur += '"';
				i++;
			} else if (ch === '"') {
				inQuotes = false;
			} else {
				cur += ch;
			}
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === ",") {
			out.push(cur.trim());
			cur = "";
		} else {
			cur += ch;
		}
	}
	out.push(cur.trim());
	return out;
}

/**
 * Parses a batch screening CSV (`name,sequence,type,ligand_smiles,ligand_ccd,copies`).
 */
export function parseBatchCsv(text: string): { ok: true; jobs: BatchJobSpec[] } | { ok: false; message: string } {
	const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (lines.length < 2) {
		return { ok: false, message: "CSV must include a header row and at least one data row." };
	}
	const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
	const col = (names: string[]) => {
		for (const n of names) {
			const idx = headers.indexOf(n);
			if (idx !== -1) return idx;
		}
		return -1;
	};
	const iName = col(["name", "job", "id"]);
	const iSeq = col(["sequence", "seq", "protein"]);
	const iType = col(["type", "molecule_type"]);
	const iSmiles = col(["ligand_smiles", "smiles"]);
	const iCcd = col(["ligand_ccd", "ccd", "ligand"]);
	const iCopies = col(["copies", "stoichiometry"]);
	const iAff = col(["affinity", "predict_affinity"]);

	if (iSeq === -1) {
		return { ok: false, message: 'CSV header must include a "sequence" column.' };
	}

	const jobs: BatchJobSpec[] = [];
	for (let rowIdx = 1; rowIdx < lines.length; rowIdx++) {
		const cells = splitCsvLine(lines[rowIdx]);
		const seqRaw = cells[iSeq] ?? "";
		const sequence = seqRaw.replace(/\s+/g, "").toUpperCase();
		if (!sequence) continue;
		const name = (iName !== -1 ? cells[iName] : "") || `Job_${rowIdx}`;
		const rawType = (iType !== -1 ? cells[iType]?.toLowerCase() : "") || "";
		const type: PolymerType =
			rawType === "dna" || rawType === "rna" || rawType === "protein" ? rawType : detectMoleculeType(sequence);
		const copiesRaw = iCopies !== -1 ? Number.parseInt(cells[iCopies] ?? "1", 10) : 1;
		const copies = Number.isInteger(copiesRaw) && copiesRaw >= 1 && copiesRaw <= 26 ? copiesRaw : 1;
		const chains: BatchJobSpec["chains"] = [{ id: "A", type, sequence, ...(copies > 1 ? { copies } : {}) }];

		const smiles = iSmiles !== -1 ? (cells[iSmiles] ?? "").trim() : "";
		const ccd = iCcd !== -1 ? (cells[iCcd] ?? "").trim().toUpperCase() : "";
		const wantAff = iAff !== -1 && /^(true|1|yes)$/i.test(cells[iAff] ?? "");
		const nextId = String.fromCharCode(65 + copies);
		if (smiles) {
			chains.push({
				id: nextId,
				type: "ligand",
				sequence: smiles,
				ligandFormat: "smiles",
				...(wantAff ? { predictAffinity: true } : {}),
			});
		} else if (ccd) {
			chains.push({
				id: nextId,
				type: "ligand",
				sequence: ccd,
				ligandFormat: "ccd",
				...(wantAff ? { predictAffinity: true } : {}),
			});
		}
		jobs.push({ name: name.slice(0, 100), chains });
	}
	if (jobs.length === 0) {
		return { ok: false, message: "No valid sequence rows found in CSV." };
	}
	return { ok: true, jobs };
}

/** Summary row used when exporting job metrics to CSV. */
export type MetricsCsvRow = {
	name: string;
	status: string;
	model: string;
	chains: number;
	residues: number;
	meanPlddt?: number;
	ptm?: number;
	iptm?: number;
	ligandIptm?: number;
	confidenceScore?: number;
	affinityPred?: number;
	binderProb?: number;
	durationSec?: number;
	owner?: string;
	createdAt?: string;
};

function csvEscape(value: string | number | undefined): string {
	if (value === undefined || value === null) return "";
	const str = String(value);
	return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/**
 * Formats an array of job/prediction summaries as an RFC-4180 CSV table.
 */
export function jobsToMetricsCsv(rows: MetricsCsvRow[]): string {
	const header = [
		"name",
		"status",
		"model",
		"chains",
		"residues",
		"mean_plddt",
		"ptm",
		"iptm",
		"ligand_iptm",
		"confidence_score",
		"affinity_pred_value",
		"binder_probability",
		"duration_s",
		"owner",
		"created_at",
	];
	const lines = [header.join(",")];
	for (const r of rows) {
		lines.push(
			[
				r.name,
				r.status,
				r.model,
				r.chains,
				r.residues,
				r.meanPlddt !== undefined ? r.meanPlddt.toFixed(2) : undefined,
				r.ptm !== undefined ? r.ptm.toFixed(4) : undefined,
				r.iptm !== undefined ? r.iptm.toFixed(4) : undefined,
				r.ligandIptm !== undefined ? r.ligandIptm.toFixed(4) : undefined,
				r.confidenceScore !== undefined ? r.confidenceScore.toFixed(4) : undefined,
				r.affinityPred !== undefined ? r.affinityPred.toFixed(4) : undefined,
				r.binderProb !== undefined ? r.binderProb.toFixed(4) : undefined,
				r.durationSec !== undefined ? r.durationSec.toFixed(1) : undefined,
				r.owner,
				r.createdAt,
			]
				.map(csvEscape)
				.join(","),
		);
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Exports chains, constraints, and affinity settings into a reproducible Boltz-2 YAML string.
 */
export function exportBoltzYaml(params: {
	chains: Pick<
		PredictionInput,
		"id" | "type" | "sequence" | "copies" | "cyclic" | "ligandFormat" | "predictAffinity" | "modifications" | "customMsa"
	>[];
	msaServer?: boolean;
	constraints?: Constraint[];
	msaPaths?: Record<string, string>;
	templatePaths?: { path: string; chainId?: string }[];
}): string {
	const lines = ["version: 1", "sequences:"];
	const affinityBinders: string[] = [];

	// Build chain IDs expanding stoichiometry copies sequentially
	let nextIdx = 0;
	const idAt = (i: number): string => {
		const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
		return alphabet[i % alphabet.length];
	};

	for (const chain of params.chains) {
		const copies = Math.max(1, Math.min(26, chain.copies ?? 1));
		const ids: string[] = [];
		if (copies === 1 && /^[A-Za-z]$/.test(chain.id) && nextIdx === 0) {
			ids.push(chain.id);
			nextIdx++;
		} else if (copies === 1 && /^[A-Za-z]$/.test(chain.id)) {
			// Preserve explicit IDs when copies === 1 on every chain
			ids.push(chain.id);
			nextIdx++;
		} else {
			for (let c = 0; c < copies; c++) {
				ids.push(idAt(nextIdx++));
			}
		}
		const idYaml = ids.length === 1 ? JSON.stringify(ids[0]) : `[${ids.map((id) => JSON.stringify(id)).join(", ")}]`;

		if (chain.type === "ligand") {
			const fmt = chain.ligandFormat ?? "smiles";
			lines.push(`  - ligand:`, `      id: ${idYaml}`, `      ${fmt}: ${JSON.stringify(chain.sequence)}`);
			if (chain.predictAffinity) {
				affinityBinders.push(ids[0]);
			}
			continue;
		}

		lines.push(`  - ${chain.type}:`, `      id: ${idYaml}`, `      sequence: ${JSON.stringify(chain.sequence)}`);
		if (chain.cyclic) {
			lines.push("      cyclic: true");
		}
		if (chain.modifications && chain.modifications.length > 0) {
			lines.push("      modifications:");
			for (const mod of chain.modifications) {
				lines.push(`        - position: ${mod.position}`, `          ccd: ${JSON.stringify(mod.ccd)}`);
			}
		}
		if (chain.type === "protein") {
			const customPath = params.msaPaths?.[chain.id];
			if (customPath) {
				lines.push(`      msa: ${JSON.stringify(customPath)}`);
			} else if (!params.msaServer) {
				lines.push("      msa: empty");
			}
		}
	}

	if (params.constraints && params.constraints.length > 0) {
		lines.push("constraints:");
		for (const c of params.constraints) {
			if (c.type === "pocket") {
				lines.push("  - pocket:");
				lines.push(`      binder: ${JSON.stringify(c.binder)}`);
				lines.push("      contacts:");
				for (const [chainId, resIdx] of c.contacts) {
					lines.push(`        - [${JSON.stringify(chainId)}, ${resIdx}]`);
				}
				if (c.maxDistance !== undefined) lines.push(`      max_distance: ${c.maxDistance}`);
				if (c.force) lines.push("      force: true");
			} else if (c.type === "bond") {
				lines.push("  - bond:");
				lines.push(`      atom1: [${JSON.stringify(c.atom1[0])}, ${c.atom1[1]}, ${JSON.stringify(c.atom1[2])}]`);
				lines.push(`      atom2: [${JSON.stringify(c.atom2[0])}, ${c.atom2[1]}, ${JSON.stringify(c.atom2[2])}]`);
			}
		}
	}

	if (params.templatePaths && params.templatePaths.length > 0) {
		lines.push("templates:");
		for (const tpl of params.templatePaths) {
			const key = tpl.path.endsWith(".pdb") ? "pdb" : "cif";
			lines.push(`  - ${key}: ${JSON.stringify(tpl.path)}`);
			if (tpl.chainId) {
				lines.push(`    chain_id: ${JSON.stringify(tpl.chainId)}`);
			}
		}
	}

	if (affinityBinders.length > 0) {
		lines.push("properties:");
		for (const binder of affinityBinders) {
			lines.push("  - affinity:", `      binder: ${JSON.stringify(binder)}`);
		}
	}

	return `${lines.join("\n")}\n`;
}

function unquoteYaml(value: string): string {
	const trimmed = value.trim();
	if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

/**
 * Parses a Boltz-2 YAML input file into chains and constraints.
 */
export function parseBoltzYaml(text: string): {
	chains: BatchJobSpec["chains"];
	constraints: Constraint[];
} {
	const lines = text.split(/\r?\n/);
	const chains: BatchJobSpec["chains"] = [];
	const constraints: Constraint[] = [];
	const affinityBinders = new Set<string>();

	let section: "none" | "sequences" | "constraints" | "properties" = "none";
	let currentChain: BatchJobSpec["chains"][number] | null = null;
	let inMods = false;
	let currentMod: Partial<ResidueModification> | null = null;
	let currentConstraint: { type: "pocket" | "bond"; data: Record<string, unknown>; contacts?: [string, number][] } | null = null;
	let inContacts = false;

	const flushChain = () => {
		if (currentMod && currentMod.position && currentMod.ccd && currentChain) {
			currentChain.modifications = [...(currentChain.modifications ?? []), currentMod as ResidueModification];
		}
		currentMod = null;
		inMods = false;
		if (currentChain && currentChain.sequence) {
			chains.push(currentChain);
		}
		currentChain = null;
	};

	const flushConstraint = () => {
		if (!currentConstraint) return;
		if (currentConstraint.type === "pocket" && typeof currentConstraint.data.binder === "string" && (currentConstraint.contacts?.length ?? 0) > 0) {
			constraints.push({
				type: "pocket",
				binder: currentConstraint.data.binder,
				contacts: currentConstraint.contacts!,
				...(typeof currentConstraint.data.maxDistance === "number" ? { maxDistance: currentConstraint.data.maxDistance } : {}),
				...(currentConstraint.data.force === true ? { force: true } : {}),
			});
		} else if (currentConstraint.type === "bond" && Array.isArray(currentConstraint.data.atom1) && Array.isArray(currentConstraint.data.atom2)) {
			constraints.push({
				type: "bond",
				atom1: currentConstraint.data.atom1 as [string, number, string],
				atom2: currentConstraint.data.atom2 as [string, number, string],
			});
		}
		currentConstraint = null;
		inContacts = false;
	};

	for (const raw of lines) {
		const trimmed = raw.trim();
		if (trimmed === "" || trimmed.startsWith("#")) continue;

		if (/^sequences:\s*$/.test(trimmed)) {
			flushChain();
			flushConstraint();
			section = "sequences";
			continue;
		}
		if (/^constraints:\s*$/.test(trimmed)) {
			flushChain();
			flushConstraint();
			section = "constraints";
			continue;
		}
		if (/^properties:\s*$/.test(trimmed)) {
			flushChain();
			flushConstraint();
			section = "properties";
			continue;
		}
		if (/^[a-zA-Z_]+:\s*$/.test(raw)) {
			flushChain();
			flushConstraint();
			section = "none";
			continue;
		}

		if (section === "sequences") {
			const typeMatch = /^-\s+(protein|dna|rna|ligand):\s*$/.exec(trimmed);
			if (typeMatch) {
				flushChain();
				const type = typeMatch[1] as MoleculeType;
				currentChain = { id: "A", type, sequence: "" };
				continue;
			}
			if (!currentChain) continue;
			if (/^modifications:\s*$/.test(trimmed)) {
				inMods = true;
				continue;
			}
			if (inMods) {
				const posMatch = /^-\s*position:\s*(\d+)/.exec(trimmed);
				if (posMatch) {
					if (currentMod && currentMod.position && currentMod.ccd) {
						currentChain.modifications = [...(currentChain.modifications ?? []), currentMod as ResidueModification];
					}
					currentMod = { position: Number.parseInt(posMatch[1], 10) };
					continue;
				}
				const ccdMatch = /^ccd:\s*(.+)$/.exec(trimmed);
				if (ccdMatch && currentMod) {
					currentMod.ccd = unquoteYaml(ccdMatch[1]).toUpperCase();
					continue;
				}
				if (/^(id|sequence|smiles|cyclic|msa):/.test(trimmed)) {
					if (currentMod && currentMod.position && currentMod.ccd) {
						currentChain.modifications = [...(currentChain.modifications ?? []), currentMod as ResidueModification];
					}
					currentMod = null;
					inMods = false;
				}
			}
			const kv = /^([a-z_]+):\s*(.+)$/.exec(trimmed);
			if (!kv) continue;
			const [, key, rawVal] = kv;
			if (key === "id") {
				const listMatch = /^\[(.+)\]$/.exec(rawVal.trim());
				if (listMatch) {
					const ids = listMatch[1].split(",").map((s) => unquoteYaml(s)).filter(Boolean);
					currentChain.id = ids[0] ?? "A";
					if (ids.length > 1) currentChain.copies = ids.length;
				} else {
					currentChain.id = unquoteYaml(rawVal);
				}
			} else if (key === "sequence") {
				currentChain.sequence = unquoteYaml(rawVal).replace(/\s+/g, "").toUpperCase();
			} else if (key === "smiles") {
				currentChain.sequence = unquoteYaml(rawVal);
				currentChain.ligandFormat = "smiles";
			} else if (key === "ccd") {
				currentChain.sequence = unquoteYaml(rawVal).toUpperCase();
				currentChain.ligandFormat = "ccd";
			} else if (key === "cyclic" && rawVal.trim().toLowerCase() === "true") {
				currentChain.cyclic = true;
			}
		} else if (section === "constraints") {
			if (/^-\s+pocket:\s*$/.test(trimmed)) {
				flushConstraint();
				currentConstraint = { type: "pocket", data: {}, contacts: [] };
				continue;
			}
			if (/^-\s+bond:\s*$/.test(trimmed)) {
				flushConstraint();
				currentConstraint = { type: "bond", data: {} };
				continue;
			}
			if (!currentConstraint) continue;
			if (/^contacts:\s*$/.test(trimmed)) {
				inContacts = true;
				continue;
			}
			if (inContacts && trimmed.startsWith("-")) {
				const m = /^-\s*\[\s*([^,\]]+)\s*,\s*(\d+)\s*\]/.exec(trimmed);
				if (m) {
					currentConstraint.contacts?.push([unquoteYaml(m[1]), Number.parseInt(m[2], 10)]);
				}
				continue;
			}
			inContacts = false;
			const kv = /^([a-z0-9_]+):\s*(.+)$/.exec(trimmed);
			if (!kv) continue;
			const [, key, val] = kv;
			if (key === "binder") currentConstraint.data.binder = unquoteYaml(val);
			else if (key === "max_distance") currentConstraint.data.maxDistance = Number.parseFloat(val);
			else if (key === "force") currentConstraint.data.force = val.trim().toLowerCase() === "true";
			else if (key === "atom1" || key === "atom2") {
				const m = /^\[\s*([^,\]]+)\s*,\s*(\d+)\s*,\s*([^\]]+)\s*\]/.exec(val.trim());
				if (m) currentConstraint.data[key] = [unquoteYaml(m[1]), Number.parseInt(m[2], 10), unquoteYaml(m[3])];
			}
		} else if (section === "properties") {
			const binderMatch = /^binder:\s*(.+)$/.exec(trimmed);
			if (binderMatch) affinityBinders.add(unquoteYaml(binderMatch[1]));
		}
	}

	flushChain();
	flushConstraint();

	for (const chain of chains) {
		if (chain.type === "ligand" && affinityBinders.has(chain.id)) {
			chain.predictAffinity = true;
		}
	}
	return { chains, constraints };
}

/** One designed amino acid sequence parsed from ProteinMPNN multi-FASTA output. */
export type DesignedSequence = {
	/** Header / design name. */
	name: string;
	/** Designed 1-letter amino acid sequence. */
	sequence: string;
	/** Negative log-likelihood score (lower is better), when reported. */
	score?: number;
	/** Sequence recovery fraction (0..1), when reported. */
	seqRecovery?: number;
};

/**
 * Parses ProteinMPNN multi-FASTA output (`mfasta`) into structured sequence records with scores.
 * @param mfasta Raw multi-FASTA text returned by ProteinMPNN.
 * @returns Parsed sequence entries.
 */
export function parseMpnnFasta(mfasta: string): DesignedSequence[] {
	const results: DesignedSequence[] = [];
	let currentHeader: string | null = null;
	let seqParts: string[] = [];

	const flush = () => {
		if (currentHeader === null) return;
		const sequence = seqParts.join("").replace(/[^A-Za-z:/]/g, "").toUpperCase();
		if (sequence.length > 0) {
			const name = currentHeader.split(",")[0]?.trim() || `design_${results.length + 1}`;
			const scoreMatch = /(?:^|[,\s])score=([+-]?\d+(?:\.\d+)?)/i.exec(currentHeader);
			const recoveryMatch = /(?:^|[,\s])seq_recovery=([+-]?\d+(?:\.\d+)?)/i.exec(currentHeader);
			results.push({
				name,
				sequence,
				...(scoreMatch ? { score: Number.parseFloat(scoreMatch[1]) } : {}),
				...(recoveryMatch ? { seqRecovery: Number.parseFloat(recoveryMatch[1]) } : {}),
			});
		}
		currentHeader = null;
		seqParts = [];
	};

	for (const raw of mfasta.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line) continue;
		if (line.startsWith(">")) {
			flush();
			currentHeader = line.slice(1).trim();
		} else {
			seqParts.push(line);
		}
	}
	flush();
	return results;
}

function tokenizeCifRow(line: string): string[] {
	const tokens: string[] = [];
	let i = 0;
	const n = line.length;
	while (i < n) {
		while (i < n && (line[i] === " " || line[i] === "\t")) i++;
		if (i >= n) break;
		const ch = line[i];
		if (ch === "'" || ch === '"') {
			const quote = ch;
			i++;
			const start = i;
			while (i < n && !(line[i] === quote && (i + 1 === n || line[i + 1] === " " || line[i + 1] === "\t"))) i++;
			tokens.push(line.slice(start, i));
			if (i < n) i++;
		} else {
			const start = i;
			while (i < n && line[i] !== " " && line[i] !== "\t") i++;
			tokens.push(line.slice(start, i));
		}
	}
	return tokens;
}

/**
 * Converts an mmCIF coordinate file's first model into standard PDB ATOM/HETATM records
 * for tools such as RFdiffusion and ProteinMPNN that require PDB input.
 * @param cifText Full mmCIF file text.
 * @returns PDB coordinate text, or an empty string if no atoms were found.
 */
export function mmcifToPdb(cifText: string): string {
	const lines = cifText.split(/\r?\n/);
	const out: string[] = [];
	let inLoop = false;
	let cols: string[] = [];
	let readingAtoms = false;
	let serial = 0;
	let firstModel: string | null = null;

	let iGroup = -1;
	let iAtom = -1;
	let iComp = -1;
	let iChain = -1;
	let iSeq = -1;
	let iX = -1;
	let iY = -1;
	let iZ = -1;
	let iOcc = -1;
	let iB = -1;
	let iElem = -1;
	let iModel = -1;

	const findCol = (names: string[]) => {
		for (const name of names) {
			const idx = cols.indexOf(name);
			if (idx !== -1) return idx;
		}
		return -1;
	};

	for (const raw of lines) {
		const trimmed = raw.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		if (trimmed === "loop_") {
			inLoop = true;
			cols = [];
			readingAtoms = false;
			continue;
		}
		if (inLoop && trimmed.startsWith("_")) {
			cols.push(trimmed.split(/\s+/)[0]);
			continue;
		}
		if (inLoop && cols.length > 0 && !readingAtoms) {
			if (cols.some((c) => c.startsWith("_atom_site."))) {
				readingAtoms = true;
				iGroup = findCol(["_atom_site.group_PDB"]);
				iAtom = findCol(["_atom_site.label_atom_id", "_atom_site.auth_atom_id"]);
				iComp = findCol(["_atom_site.label_comp_id", "_atom_site.auth_comp_id"]);
				iChain = findCol(["_atom_site.auth_asym_id", "_atom_site.label_asym_id"]);
				iSeq = findCol(["_atom_site.auth_seq_id", "_atom_site.label_seq_id"]);
				iX = findCol(["_atom_site.Cartn_x"]);
				iY = findCol(["_atom_site.Cartn_y"]);
				iZ = findCol(["_atom_site.Cartn_z"]);
				iOcc = findCol(["_atom_site.occupancy"]);
				iB = findCol(["_atom_site.B_iso_or_equiv"]);
				iElem = findCol(["_atom_site.type_symbol"]);
				iModel = findCol(["_atom_site.pdbx_PDB_model_num"]);
			} else {
				inLoop = false;
				cols = [];
				continue;
			}
		}
		if (!readingAtoms) continue;
		if (trimmed.startsWith("_") || trimmed.startsWith("data_") || trimmed === "loop_") {
			break;
		}
		const tokens = tokenizeCifRow(trimmed);
		if (tokens.length < cols.length) continue;
		if (iModel !== -1) {
			const modelNum = tokens[iModel];
			if (firstModel === null) firstModel = modelNum;
			else if (modelNum !== firstModel) break;
		}
		const group = iGroup !== -1 ? tokens[iGroup] : "ATOM";
		if (group !== "ATOM" && group !== "HETATM") continue;
		const x = iX !== -1 ? Number.parseFloat(tokens[iX]) : Number.NaN;
		const y = iY !== -1 ? Number.parseFloat(tokens[iY]) : Number.NaN;
		const z = iZ !== -1 ? Number.parseFloat(tokens[iZ]) : Number.NaN;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

		serial++;
		const rec = group.padEnd(6, " ");
		const serialStr = String(serial % 100000).padStart(5, " ");
		const atomRaw = (iAtom !== -1 ? tokens[iAtom] : "CA").slice(0, 4);
		const atomStr = atomRaw.length === 4 ? atomRaw : ` ${atomRaw.padEnd(3, " ")}`;
		const resName = (iComp !== -1 ? tokens[iComp] : "ALA").slice(0, 3).padStart(3, " ");
		const chainId = (iChain !== -1 ? tokens[iChain] : "A").slice(0, 1) || "A";
		const resSeqNum = iSeq !== -1 ? Number.parseInt(tokens[iSeq], 10) : 1;
		const resSeqStr = String(Number.isFinite(resSeqNum) ? resSeqNum : 1).padStart(4, " ").slice(-4);
		const occ = iOcc !== -1 && Number.isFinite(Number.parseFloat(tokens[iOcc])) ? Number.parseFloat(tokens[iOcc]) : 1.0;
		const b = iB !== -1 && Number.isFinite(Number.parseFloat(tokens[iB])) ? Number.parseFloat(tokens[iB]) : 0.0;
		const elem = (iElem !== -1 ? tokens[iElem] : atomRaw[0] ?? "C").slice(0, 2).padStart(2, " ");

		out.push(
			`${rec}${serialStr} ${atomStr} ${resName} ${chainId}${resSeqStr}    ${x.toFixed(3).padStart(8, " ")}${y.toFixed(3).padStart(8, " ")}${z.toFixed(3).padStart(8, " ")}${occ.toFixed(2).padStart(6, " ")}${b.toFixed(2).padStart(6, " ")}          ${elem}`,
		);
	}
	if (out.length === 0) return "";
	out.push("END");
	return `${out.join("\n")}\n`;
}
