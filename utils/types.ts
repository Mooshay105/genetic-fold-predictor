import type { PredictionModel } from "./models";

/** Molecule types the app can fold. */
export type MoleculeType = "protein" | "dna" | "rna" | "ligand";

/** Polymer molecule types (have a sequence of residues/nucleotides). */
export type PolymerType = "protein" | "dna" | "rna";

/** How a small-molecule ligand or ion is specified. */
export type LigandFormat = "smiles" | "ccd";

/** A post-translational modification or non-standard residue at a 1-based position. */
export type ResidueModification = {
	/** 1-based residue index in the chain sequence. */
	position: number;
	/** 3-letter (or up to 5-character) PDB Chemical Component Dictionary code, e.g. SEP, TPO, NAG. */
	ccd: string;
};

/** User-supplied multiple sequence alignment attached to a protein chain. */
export type CustomMsa = {
	/** Alignment file format. */
	format: "a3m" | "csv";
	/** Full text contents of the alignment file. */
	content: string;
	/** Optional display file name. */
	name?: string;
};

/** Pocket contact constraint guiding a ligand or binder chain toward specified receptor residues. */
export type PocketConstraint = {
	type: "pocket";
	/** Chain ID of the binder (typically a ligand or peptide chain). */
	binder: string;
	/** Receptor contacts as `[chainId, 1-based residue index]` pairs. */
	contacts: [string, number][];
	/** Optional maximum contact distance in Å (Boltz-2 default 6.0). */
	maxDistance?: number;
	/** Whether to enforce with steering potential. */
	force?: boolean;
};

/** Covalent bond constraint between two specific atoms. */
export type BondConstraint = {
	type: "bond";
	/** First atom as `[chainId, 1-based residue index, atomName]`. */
	atom1: [string, number, string];
	/** Second atom as `[chainId, 1-based residue index, atomName]`. */
	atom2: [string, number, string];
};

/** A structural constraint passed to Boltz-2. */
export type Constraint = PocketConstraint | BondConstraint;

/** A structural template (.cif or .pdb) to guide prediction. */
export type TemplateInput = {
	/** Display file name. */
	name: string;
	/** File format. */
	format: "cif" | "pdb";
	/** Full coordinate file contents. */
	text: string;
	/** Optional chain ID in the target complex this template applies to. */
	chainId?: string;
};

/** How multiple sequence alignments are obtained for protein chains without a custom MSA. */
export type MsaMode = "single" | "server";

/** Inference hyperparameters and model controls. */
export type PredictionOptions = {
	/** Number of trunk recycling iterations (1-10, default 3). */
	recyclingSteps?: number;
	/** Number of diffusion sampling steps (10-500, default 50 cloud / 200 local). */
	samplingSteps?: number;
	/** Number of diffusion samples / models to generate (1-10, default 1). */
	diffusionSamples?: number;
	/** Diffusion step scale / temperature (0.5-3.0, Boltz-2 default ~1.638). */
	stepScale?: number;
	/** Optional integer random seed for reproducibility. */
	seed?: number;
	/** Enable Boltz-2 physical steering potentials (`--use_potentials`) to reduce clashes. */
	usePotentials?: boolean;
	/** MSA mode: single-sequence or MSA server. */
	msaMode?: MsaMode;
	/** Preferred output coordinate format. */
	outputFormat?: "mmcif" | "pdb";
};

/** One molecule in a prediction request. */
export type PredictionInput = {
	/** Molecule type. */
	type: MoleculeType;
	/** One-letter polymer sequence, or SMILES/CCD string when `type === "ligand"`. */
	sequence: string;
	/** Chain ID, `A` onwards. */
	id: string;
	/** Stoichiometry: number of identical copies of this entity (default 1). */
	copies?: number;
	/** Whether a polymer chain is cyclic (supported by Boltz-2). */
	cyclic?: boolean;
	/** How `sequence` is interpreted when `type === "ligand"` (`smiles` or `ccd`). */
	ligandFormat?: LigandFormat;
	/** Request Boltz-2 binding affinity prediction for this ligand chain. */
	predictAffinity?: boolean;
	/** Modified residues / PTMs along a polymer chain. */
	modifications?: ResidueModification[];
	/** Custom uploaded MSA for this chain. */
	customMsa?: CustomMsa;
	/** Single-sequence, custom, or server-fetched MSA keyed by database name. */
	msa?: Record<
		string,
		{
			csv?: {
				alignment: string;
				format: "csv";
			};
			a3m?: {
				alignment: string;
				format: "a3m";
			};
		}
	>;
	/** Structure format to return. */
	output_format: "pdb";
};

/** Boltz-2 ligand binding affinity prediction. */
export type AffinityPrediction = {
	/** Predicted log10(IC50 in uM) / affinity value (lower = tighter binder). */
	predValue?: number;
	/** Predicted probability (0..1) that the ligand is a binder. */
	probabilityBinary?: number;
	/** Chain ID of the binder ligand. */
	binder?: string;
};

/** Quantitative confidence metrics returned alongside a predicted structure. */
export type ConfidenceMetrics = {
	/** Overall ranking / confidence score (0..1). */
	confidenceScore?: number;
	/** Predicted TM-score for the whole complex (0..1). */
	ptm?: number;
	/** Interface predicted TM-score (0..1), critical for multimers & complexes. */
	iptm?: number;
	/** Protein-ligand interface pTM (0..1). */
	ligandIptm?: number;
	/** Protein-protein interface pTM (0..1). */
	proteinIptm?: number;
	/** Mean per-residue pLDDT across the complex (0..100). */
	complexPlddt?: number;
	/** Mean interface pLDDT (0..100). */
	complexIplddt?: number;
	/** Mean Predicted Distance Error in Å. */
	complexPde?: number;
	/** Per-chain pTM scores. */
	chainsPtm?: Record<string, number>;
	/** Pairwise chain-chain ipTM scores. */
	pairChainsIptm?: Record<string, Record<string, number>>;
	/** Per-residue pLDDT scores (0..100). */
	plddt?: number[];
	/** Downsampled or full N×N Predicted Aligned Error matrix in Å. */
	pae?: number[][];
	/** Total residue count represented by the PAE matrix (when downsampled). */
	paeSize?: number;
	/** Ligand binding affinity prediction (Boltz-2). */
	affinity?: AffinityPrediction;
};

/** One ranked structural model within an ensemble prediction. */
export type StructureModel = {
	/** 0-based model rank (0 is top-ranked). */
	index: number;
	/** Full mmCIF or PDB coordinate file text. */
	text: string;
	/** File format. */
	format: "pdb" | "cif";
	/** Confidence scores for this model. */
	confidence?: ConfidenceMetrics;
};

/** Reproducibility provenance recorded for every prediction run. */
export type RunProvenance = {
	/** Prediction engine used for the run. */
	model: PredictionModel;
	/** Where the prediction ran. */
	backend: "fold-server";
	/** Engine or server version string when known. */
	engineVersion?: string;
	/** fold-server version that ran the job. Missing from bundles made by older servers. */
	serverVersion?: string;
	/** Package pin fold-server installs for the engine, such as `boltz==2.2.1`, when the engine ran from its managed install. */
	enginePackage?: string;
	/** Pinned model weights as `repository@revision`, when fold-server pins them for the engine. */
	modelRevision?: string;
	/** SHA-256 digests of the checkpoint files the run was verified against, by file name. */
	weightsSha256?: Record<string, string>;
	/** ISO timestamp when the prediction completed. */
	timestamp: string;
	/** Duration in milliseconds. */
	durationMs?: number;
	/** MSA mode actually used. */
	msaMode: MsaMode | "custom";
	/** Inference options used. */
	options?: PredictionOptions;
	/** Exact Boltz YAML input when available. */
	yaml?: string;
};

/** Live execution stage reported while a fold-server job is running. */
export type JobProgress = {
	/** Current pipeline phase. */
	stage: "queued" | "msa" | "processing" | "predicting" | "writing";
	/** Completion percentage (0-100) within the current stage, when known. */
	percent?: number;
	/** Short human-readable line from Boltz output. */
	detail?: string;
};

/** A predicted structure file. */
export type Structure = {
	/** Full file contents. */
	text: string;
	/** File format, used for parsing and the download extension. */
	format: "pdb" | "cif";
};
