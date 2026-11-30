import { Experience } from "./preferences";

/** Parts of the workbench a tour step can point at, matched by their `data-tour` attribute. */
export type TourTarget = "chains" | "add-chain" | "search" | "model" | "predict" | "viewer" | "menus" | "jobs";

/** One card of the guided tour. */
export type TourStep = {
	/** Stable key for the step. */
	id: string;
	/** Short heading. */
	title: string;
	/** What the step explains, in a sentence or three. */
	body: string;
	/** The part of the page to highlight, if any. */
	target?: TourTarget;
	/** True for steps that teach the science rather than the app; only beginners see them. */
	science?: boolean;
	/** True when the step offers to load the example protein. */
	offersExample?: boolean;
};

/** A small, well-studied protein that folds quickly; used by the tour and the File menu. */
export const EXAMPLE_PROTEIN = {
	name: "Ubiquitin (human)",
	sequence: "MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG",
};

/** Every tour step, in order; {@link tourSteps} picks the ones for a guidance level. */
export const TOUR_STEPS: TourStep[] = [
	{
		id: "chains-of-letters",
		title: "A protein is a chain of letters",
		body: "Each protein is a chain of amino acids, written as one letter each, like MQIFVK. The order of the letters decides the shape the chain folds into, and the shape decides what the protein does.",
		science: true,
	},
	{
		id: "why-predict",
		title: "Why predict the shape?",
		body: "Measuring a shape in the lab can take months. Models such as Boltz-2 learned from thousands of solved structures, so they can predict a shape from the letters alone in a few minutes.",
		science: true,
	},
	{
		id: "chains",
		title: "Your chains",
		body: "This list holds what you want to fold. One protein is one chain. Add more chains to fold a complex, such as two proteins that bind, or a protein with DNA or a drug-like ligand.",
		target: "chains",
	},
	{
		id: "add-chain",
		title: "Add a sequence",
		body: "Paste a sequence or a FASTA file here and press +. To start with something known to work, load ubiquitin, a small human protein.",
		target: "add-chain",
		offersExample: true,
	},
	{
		id: "search",
		title: "Find a known protein",
		body: "Search UniProt by name, gene or accession to add a protein without copying its letters.",
		target: "search",
	},
	{
		id: "predict",
		title: "Predict",
		body: "Pick a model and press Predict. Boltz-2 is the default and handles proteins, DNA, RNA and ligands. A prediction usually takes one to three minutes.",
		target: "predict",
	},
	{
		id: "viewer",
		title: "Read the result",
		body: "Drag to turn the structure and scroll to zoom. The colour is the model's confidence (pLDDT): blue parts are reliable, yellow and orange parts are guesses. Loose ends are often orange; that is normal.",
		target: "viewer",
	},
	{
		id: "jobs",
		title: "Big or private jobs",
		body: "Jobs too big for NVIDIA's hosted model, or that must not leave your lab, run on a fold-server you host. Connect yours, or your organization's, in Settings under Fold servers.",
		target: "jobs",
	},
	{
		id: "menus",
		title: "Everything else",
		body: "Imports, exports, batch screens, constraints, templates and viewer options are in these menus. Help, then Take the tour, brings this guide back.",
		target: "menus",
	},
];

/**
 * Picks the tour steps for a guidance level.
 * @param experience The level the user chose.
 * @returns Every step for `learner`, the app steps for `scientist`, and none for `expert`.
 */
export function tourSteps(experience: Experience): TourStep[] {
	if (experience === "expert") return [];
	if (experience === "scientist") return TOUR_STEPS.filter((step) => !step.science);
	return TOUR_STEPS;
}
