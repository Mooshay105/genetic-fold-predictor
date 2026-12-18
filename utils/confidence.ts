import { AffinityPrediction, ConfidenceMetrics } from "./types";

/** One residue parsed from a PDB or mmCIF structure file. */
export type ParsedResidue = {
	/** Chain identifier (e.g. `A`). */
	chain: string;
	/** Residue sequence number. */
	resSeq: number;
	/** 3-letter residue or ligand code (e.g. `MET`, `ATP`). */
	resName: string;
	/** 1-letter amino acid / nucleotide code, or `X` for non-standard / ligands. */
	letter: string;
	/** Per-residue pLDDT score normalized to 0..100. */
	plddt: number;
	/** True for non-polymer HETATM records (ligands, ions, cofactors). */
	isHet: boolean;
	/** Representative coordinates (Cα for proteins, C4'/C1' for nucleic acids, centroid/first atom for ligands). */
	coord?: [number, number, number];
};

/** Summary statistics for one chain in a structure. */
export type ChainSummary = {
	/** Chain identifier. */
	chain: string;
	/** Number of residues (or ligand entries). */
	length: number;
	/** Mean pLDDT across this chain (0..100). */
	meanPlddt: number;
	/** Whether this chain consists solely of HETATM ligand/ion records. */
	isLigand: boolean;
	/** 0-based start index in the flat residue list. */
	startIndex: number;
};

/** Standard 3-letter to 1-letter residue mapping (amino acids + common DNA/RNA + PTMs). */
const THREE_TO_ONE: Record<string, string> = {
	ALA: "A", ARG: "R", ASN: "N", ASP: "D", CYS: "C",
	GLN: "Q", GLU: "E", GLY: "G", HIS: "H", ILE: "I",
	LEU: "L", LYS: "K", MET: "M", PHE: "F", PRO: "P",
	SER: "S", THR: "T", TRP: "W", TYR: "Y", VAL: "V",
	SEC: "U", PYL: "O", MSE: "M", SEP: "S", TPO: "T", PTR: "Y",
	DA: "A", DT: "T", DG: "G", DC: "C",
	A: "A", U: "U", G: "G", C: "C",
};

/** Maps a 3-letter residue name to its 1-letter code. */
function threeToOne(resName: string): string {
	return THREE_TO_ONE[resName.toUpperCase()] ?? "X";
}

/** AlphaFold standard pLDDT color bands (hex colors). */
export const PLDDT_BANDS = [
	{ min: 90, label: "Very high (>90)", shortLabel: "Very high", color: "#0053D6" },
	{ min: 70, label: "Confident (70–90)", shortLabel: "Confident", color: "#65CBF3" },
	{ min: 50, label: "Low (50–70)", shortLabel: "Low", color: "#FFDB13" },
	{ min: 0, label: "Very low (<50)", shortLabel: "Very low", color: "#FF7D45" },
] as const;

function plddtBand(plddt: number) {
	return PLDDT_BANDS.find((band) => plddt >= band.min) ?? PLDDT_BANDS[PLDDT_BANDS.length - 1];
}

/**
 * Returns the AlphaFold standard hex color for a pLDDT value (0..100).
 * @param plddt Per-residue pLDDT score (0..100).
 */
export function plddtColor(plddt: number): string {
	return plddtBand(plddt).color;
}

/**
 * Returns the human-readable confidence band label for a pLDDT value (0..100).
 * @param plddt Per-residue pLDDT score (0..100).
 */
export function plddtBandLabel(plddt: number): string {
	return plddtBand(plddt).shortLabel;
}

/**
 * Tokenizes one mmCIF data line, handling single- and double-quoted strings.
 * @param line Trimmed mmCIF data line.
 * @returns Parsed field tokens.
 */
export function tokenizeCifLine(line: string): string[] {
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
 * Iterates data rows in the first `_atom_site.` loop of an mmCIF file.
 * Calls `onHeader` once with a column-index resolver (names without the `_atom_site.` prefix);
 * returning `false` from `onHeader` or `onRow` stops iteration early.
 * @param text Full mmCIF file text.
 * @param onHeader Called once after the `_atom_site.` column list is read.
 * @param onRow Called for each tokenized data row with at least as many tokens as columns.
 */
export function forEachCifAtomRow(
	text: string,
	onHeader: (colIdx: (...names: string[]) => number) => boolean | void,
	onRow: (tokens: string[]) => boolean | void,
): void {
	const columns: string[] = [];
	let inAtomLoop = false;
	let readingData = false;
	const colIdx = (...names: string[]) => {
		for (const name of names) {
			const idx = columns.indexOf(name);
			if (idx !== -1) return idx;
		}
		return -1;
	};

	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith("#")) continue;
		if (line === "loop_") {
			if (readingData) break;
			columns.length = 0;
			inAtomLoop = true;
			continue;
		}
		if (inAtomLoop && line.startsWith("_atom_site.")) {
			columns.push(line.slice("_atom_site.".length).split(/\s+/)[0]);
			continue;
		}
		if (inAtomLoop && line.startsWith("_")) {
			if (columns.length > 0) break;
			inAtomLoop = false;
			continue;
		}
		if (!inAtomLoop || columns.length === 0) continue;
		if (!readingData) {
			readingData = true;
			if (onHeader(colIdx) === false) break;
		}
		if (line.startsWith("data_") || line === "stop_") break;
		const tokens = tokenizeCifLine(line);
		if (tokens.length < columns.length) continue;
		if (onRow(tokens) === false) break;
	}
}

type RawResidueAcc = {
	chain: string;
	resSeq: number;
	resName: string;
	isHet: boolean;
	bSum: number;
	bCount: number;
	coord?: [number, number, number];
	coordPriority: number;
};

function atomPriority(atomName: string): number {
	if (atomName === "CA") return 3;
	if (atomName === "C4'" || atomName === "C1'" || atomName === "P") return 2;
	return 1;
}

function finalizeResidues(ordered: RawResidueAcc[]): ParsedResidue[] {
	if (ordered.length === 0) return [];
	let maxB = 0;
	for (const r of ordered) {
		const avg = r.bCount > 0 ? r.bSum / r.bCount : 0;
		if (avg > maxB) maxB = avg;
	}
	const scale = maxB > 0 && maxB <= 1.05 ? 100 : 1;
	return ordered.map((r) => {
		const raw = r.bCount > 0 ? r.bSum / r.bCount : 0;
		const plddt = Math.max(0, Math.min(100, raw * scale));
		return {
			chain: r.chain,
			resSeq: r.resSeq,
			resName: r.resName,
			letter: r.isHet ? "?" : threeToOne(r.resName),
			plddt,
			isHet: r.isHet,
			...(r.coord ? { coord: r.coord } : {}),
		};
	});
}

function parsePdbResidues(text: string): ParsedResidue[] {
	const map = new Map<string, RawResidueAcc>();
	const ordered: RawResidueAcc[] = [];
	const lines = text.split(/\r?\n/);
	for (const line of lines) {
		const rec = line.slice(0, 6).trim();
		if (rec === "ENDMDL") break;
		if (rec !== "ATOM" && rec !== "HETATM") continue;
		const atomName = line.slice(12, 16).trim();
		const resName = line.slice(17, 20).trim();
		if (resName === "HOH" || resName === "WAT") continue;
		const chain = line.slice(21, 22).trim() || "A";
		const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10);
		if (Number.isNaN(resSeq)) continue;
		const x = Number.parseFloat(line.slice(30, 38).trim());
		const y = Number.parseFloat(line.slice(38, 46).trim());
		const z = Number.parseFloat(line.slice(46, 54).trim());
		const b = Number.parseFloat(line.slice(60, 66).trim());
		const key = `${chain}:${resSeq}:${rec === "HETATM" ? resName : ""}`;
		let acc = map.get(key);
		if (!acc) {
			acc = { chain, resSeq, resName, isHet: rec === "HETATM", bSum: 0, bCount: 0, coordPriority: 0 };
			map.set(key, acc);
			ordered.push(acc);
		}
		if (Number.isFinite(b)) {
			acc.bSum += b;
			acc.bCount += 1;
		}
		const prio = atomPriority(atomName);
		if (prio > acc.coordPriority && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
			acc.coord = [x, y, z];
			acc.coordPriority = prio;
		}
	}
	return finalizeResidues(ordered);
}

function parseCifResidues(text: string): ParsedResidue[] {
	const map = new Map<string, RawResidueAcc>();
	const ordered: RawResidueAcc[] = [];
	let firstModel: string | null = null;
	let iGroup = -1;
	let iAtom = -1;
	let iComp = -1;
	let iChain = -1;
	let iSeq = -1;
	let iX = -1;
	let iY = -1;
	let iZ = -1;
	let iB = -1;
	let iModel = -1;

	forEachCifAtomRow(
		text,
		(colIdx) => {
			iGroup = colIdx("group_PDB");
			iAtom = colIdx("label_atom_id", "auth_atom_id");
			iComp = colIdx("label_comp_id", "auth_comp_id");
			iChain = colIdx("auth_asym_id", "label_asym_id");
			iSeq = colIdx("auth_seq_id", "label_seq_id");
			iX = colIdx("Cartn_x");
			iY = colIdx("Cartn_y");
			iZ = colIdx("Cartn_z");
			iB = colIdx("B_iso_or_equiv");
			iModel = colIdx("pdbx_PDB_model_num");
		},
		(tokens) => {
			if (iModel !== -1) {
				const modelNum = tokens[iModel];
				if (firstModel === null) firstModel = modelNum;
				else if (modelNum !== firstModel) return false;
			}
			const group = iGroup !== -1 ? tokens[iGroup] : "ATOM";
			if (group !== "ATOM" && group !== "HETATM") return;
			const resName = iComp !== -1 ? tokens[iComp] : "UNK";
			if (resName === "HOH" || resName === "WAT") return;
			const chain = (iChain !== -1 ? tokens[iChain] : "A") || "A";
			const parsedSeq = Number.parseInt(iSeq !== -1 ? tokens[iSeq] : "1", 10);
			const resSeq = Number.isNaN(parsedSeq) ? 1 : parsedSeq;
			const atomName = iAtom !== -1 ? tokens[iAtom] : "";
			const x = iX !== -1 ? Number.parseFloat(tokens[iX]) : Number.NaN;
			const y = iY !== -1 ? Number.parseFloat(tokens[iY]) : Number.NaN;
			const z = iZ !== -1 ? Number.parseFloat(tokens[iZ]) : Number.NaN;
			const b = iB !== -1 ? Number.parseFloat(tokens[iB]) : Number.NaN;

			const key = `${chain}:${resSeq}:${group === "HETATM" ? resName : ""}`;
			let acc = map.get(key);
			if (!acc) {
				acc = { chain, resSeq, resName, isHet: group === "HETATM", bSum: 0, bCount: 0, coordPriority: 0 };
				map.set(key, acc);
				ordered.push(acc);
			}
			if (Number.isFinite(b)) {
				acc.bSum += b;
				acc.bCount += 1;
			}
			const prio = atomPriority(atomName);
			if (prio > acc.coordPriority && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
				acc.coord = [x, y, z];
				acc.coordPriority = prio;
			}
		},
	);
	return finalizeResidues(ordered);
}

/**
 * Parses residue records (including normalized 0..100 pLDDT and coordinates) from mmCIF or PDB text.
 * @param text Coordinate file contents.
 * @param format File format (`cif` or `pdb`).
 */
export function parseResidues(text: string, format: "pdb" | "cif"): ParsedResidue[] {
	return format === "pdb" ? parsePdbResidues(text) : parseCifResidues(text);
}

/**
 * Computes mean pLDDT and per-chain summaries from parsed residues.
 * @param residues Parsed residue list.
 */
export function summarizeResidues(residues: ParsedResidue[]): {
	meanPlddt: number;
	chains: ChainSummary[];
} {
	if (residues.length === 0) return { meanPlddt: 0, chains: [] };
	let total = 0;
	const chains: ChainSummary[] = [];
	const byChain = new Map<string, { sum: number; count: number; allHet: boolean; startIndex: number }>();
	residues.forEach((res, idx) => {
		total += res.plddt;
		let entry = byChain.get(res.chain);
		if (!entry) {
			entry = { sum: 0, count: 0, allHet: res.isHet, startIndex: idx };
			byChain.set(res.chain, entry);
		}
		entry.sum += res.plddt;
		entry.count += 1;
		entry.allHet = entry.allHet && res.isHet;
	});
	for (const [chain, entry] of byChain) {
		chains.push({
			chain,
			length: entry.count,
			meanPlddt: entry.sum / entry.count,
			isLigand: entry.allHet,
			startIndex: entry.startIndex,
		});
	}
	return { meanPlddt: total / residues.length, chains };
}

/**
 * Detects whether B-factors in a structure file are in 0..1 scale (true) or 0..100 scale (false).
 * Used by 3Dmol coloring so pLDDT renders identically regardless of engine conventions.
 */
export function detectUnitScalePlddt(text: string, format: "pdb" | "cif"): boolean {
	let maxB = 0;
	let seen = 0;
	if (format === "pdb") {
		for (const line of text.split(/\r?\n/)) {
			if (line.startsWith("ATOM  ") || line.startsWith("HETATM")) {
				const b = Number.parseFloat(line.slice(60, 66).trim());
				if (Number.isFinite(b) && b > 0) {
					if (b > maxB) maxB = b;
					if (++seen >= 200) break;
				}
			}
		}
	} else {
		let bCol = -1;
		forEachCifAtomRow(
			text,
			(colIdx) => {
				bCol = colIdx("B_iso_or_equiv");
				return bCol !== -1;
			},
			(tokens) => {
				const b = Number.parseFloat(tokens[bCol] ?? "");
				if (Number.isFinite(b) && b > 0) {
					if (b > maxB) maxB = b;
					if (++seen >= 200) return false;
				}
			},
		);
	}
	return maxB > 0 && maxB <= 1.05;
}

/**
 * Downsamples a square N×N numeric matrix to at most `maxDim × maxDim` via block averaging.
 * Preserves small matrices untouched.
 */
export function downsampleMatrix(matrix: number[][], maxDim = 200): number[][] {
	const n = matrix.length;
	if (n === 0 || n <= maxDim) return matrix;
	const out: number[][] = [];
	const step = n / maxDim;
	for (let r = 0; r < maxDim; r++) {
		const r0 = Math.floor(r * step);
		const r1 = Math.max(r0 + 1, Math.min(n, Math.floor((r + 1) * step)));
		const row: number[] = [];
		for (let c = 0; c < maxDim; c++) {
			const c0 = Math.floor(c * step);
			const c1 = Math.max(c0 + 1, Math.min(n, Math.floor((c + 1) * step)));
			let sum = 0;
			let count = 0;
			for (let i = r0; i < r1; i++) {
				const src = matrix[i];
				if (!src) continue;
				for (let j = c0; j < c1; j++) {
					const val = src[j];
					if (typeof val === "number" && Number.isFinite(val)) {
						sum += val;
						count++;
					}
				}
			}
			row.push(count > 0 ? Math.round((sum / count) * 100) / 100 : 0);
		}
		out.push(row);
	}
	return out;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizePlddtValue(value: number | undefined): number | undefined {
	if (value === undefined) return undefined;
	return value <= 1.05 ? value * 100 : value;
}

function asNumberRecord(value: unknown): Record<string, number> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		const num = asNumber(v);
		if (num !== undefined) out[k] = num;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function asNestedNumberRecord(value: unknown): Record<string, Record<string, number>> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const out: Record<string, Record<string, number>> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		const inner = asNumberRecord(v);
		if (inner) out[k] = inner;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Normalizes confidence JSON from the Boltz-2 CLI or OpenFold3
 * into a unified `ConfidenceMetrics` object.
 * @param raw Raw JSON object containing score fields.
 * @param affinityRaw Optional Boltz-2 affinity JSON object.
 * @param residues Optional parsed residues used to fill in mean/per-residue pLDDT if missing.
 */
export function normalizeConfidence(
	raw: Record<string, unknown> | undefined,
	affinityRaw?: Record<string, unknown>,
	residues?: ParsedResidue[],
): ConfidenceMetrics {
	const r = raw ?? {};
	const metrics: ConfidenceMetrics = {};

	const confidenceScore = asNumber(r.confidence_score ?? r.confidenceScore ?? r.sample_ranking_score ?? r.ranking_score);
	const ptm = asNumber(r.ptm);
	const iptm = asNumber(r.iptm);
	const ligandIptm = asNumber(r.ligand_iptm ?? r.ligandIptm);
	const proteinIptm = asNumber(r.protein_iptm ?? r.proteinIptm);
	const complexPlddt = normalizePlddtValue(asNumber(r.complex_plddt ?? r.complexPlddt ?? r.avg_plddt ?? r.plddt_mean));
	const complexIplddt = normalizePlddtValue(asNumber(r.complex_iplddt ?? r.complexIplddt));
	const complexPde = asNumber(r.complex_pde ?? r.complexPde ?? r.pde);
	const chainsPtm = asNumberRecord(r.chains_ptm ?? r.chainsPtm);
	const pairChainsIptm = asNestedNumberRecord(r.pair_chains_iptm ?? r.pairChainsIptm);

	if (confidenceScore !== undefined) metrics.confidenceScore = confidenceScore;
	if (ptm !== undefined) metrics.ptm = ptm;
	if (iptm !== undefined) metrics.iptm = iptm;
	if (ligandIptm !== undefined) metrics.ligandIptm = ligandIptm;
	if (proteinIptm !== undefined) metrics.proteinIptm = proteinIptm;
	if (complexPlddt !== undefined) metrics.complexPlddt = complexPlddt;
	if (complexIplddt !== undefined) metrics.complexIplddt = complexIplddt;
	if (complexPde !== undefined) metrics.complexPde = complexPde;
	if (chainsPtm) metrics.chainsPtm = chainsPtm;
	if (pairChainsIptm) metrics.pairChainsIptm = pairChainsIptm;

	if (Array.isArray(r.pae) && r.pae.length > 0 && Array.isArray(r.pae[0])) {
		const matrix = r.pae as number[][];
		metrics.paeSize = asNumber(r.paeSize) ?? matrix.length;
		metrics.pae = downsampleMatrix(matrix);
	}

	const affSrc = affinityRaw ?? (typeof r.affinity === "object" && r.affinity !== null ? (r.affinity as Record<string, unknown>) : r);
	const predValue = asNumber(affSrc.affinity_pred_value ?? affSrc.predValue);
	const probabilityBinary = asNumber(affSrc.affinity_probability_binary ?? affSrc.probabilityBinary);
	if (predValue !== undefined || probabilityBinary !== undefined) {
		const affinity: AffinityPrediction = {};
		if (predValue !== undefined) affinity.predValue = predValue;
		if (probabilityBinary !== undefined) affinity.probabilityBinary = probabilityBinary;
		if (typeof affSrc.binder === "string") affinity.binder = affSrc.binder;
		metrics.affinity = affinity;
	}

	if (residues && residues.length > 0) {
		const plddtList = residues.map((res) => Math.round(res.plddt * 10) / 10);
		metrics.plddt = plddtList;
		if (metrics.complexPlddt === undefined) {
			metrics.complexPlddt = summarizeResidues(residues).meanPlddt;
		}
	}

	return metrics;
}
