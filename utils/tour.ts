/** Parts of the workbench a tour step can point at, matched by their `data-tour` attribute. */
export type TourTarget = "chains" | "add-chain" | "msa" | "search" | "model" | "predict" | "viewer" | "menus" | "jobs";

/** Which guided tour to run: the full folding course, the short one, or only the app tour. */
export type Course = "full" | "lite" | "app";

/** Name and description of the two folding courses a beginner can pick between. */
export const COURSES: Record<Exclude<Course, "app">, { title: string; description: string }> = {
	lite: {
		title: "The short course",
		description: "What a protein is, why we predict its shape, and what an MSA is. Then the app. About 11 steps.",
	},
	full: {
		title: "The full course",
		description: "Amino acids, how chains fold, DNA, RNA and ligands, MSAs and every confidence score. Then the app. About 17 steps.",
	},
};

/** One card of the guided tour. */
export type TourStep = {
	/** Stable key for the step. */
	id: string;
	/** Short heading. */
	title: string;
	/** What the step explains, in a few sentences. */
	body: string;
	/** The courses that include this step. */
	courses: Course[];
	/** The part of the page to spotlight, if any. */
	target?: TourTarget;
	/** True when the step offers to load the example protein. */
	offersExample?: boolean;
};

/** A small, well-studied protein that folds quickly; used by the tour and the File menu. */
export const EXAMPLE_PROTEIN = {
	name: "Ubiquitin (human)",
	sequence: "MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG",
};

const ALL: Course[] = ["full", "lite", "app"];
const BEGINNERS: Course[] = ["full", "lite"];
const FULL: Course[] = ["full"];

/** Every tour step, in order; {@link tourSteps} picks the ones for a course. */
export const TOUR_STEPS: TourStep[] = [
	{
		id: "chains-of-letters",
		title: "A protein is a chain of letters",
		body: "Each protein is a chain of amino acids, written as one letter each, like MQIFVK. The order of the letters decides the shape the chain folds into, and the shape decides what the protein does: carry oxygen, copy DNA, fight an infection.",
		courses: BEGINNERS,
	},
	{
		id: "amino-acids",
		title: "Twenty building blocks",
		body: "There are 20 amino acids. Some are oily and avoid water; others are charged and like it. As the chain folds, the oily ones bury themselves in the middle and the charged ones stay on the outside. That push and pull is most of what gives a protein its shape.",
		courses: FULL,
	},
	{
		id: "secondary-structure",
		title: "Helices and sheets",
		body: "Short stretches of the chain first curl into spirals (helices) or line up side by side into flat sheets, joined by loose loops. Those pieces then pack together into the final 3D shape. After a prediction, colour by Secondary to see them.",
		courses: FULL,
	},
	{
		id: "why-predict",
		title: "Why predict the shape?",
		body: "Measuring a shape in the lab can take months and does not always work. Models such as Boltz-2 learned from the hundreds of thousands of shapes already solved, so they can predict a new one from the letters alone in a few minutes.",
		courses: BEGINNERS,
	},
	{
		id: "beyond-proteins",
		title: "DNA, RNA and ligands",
		body: "Proteins rarely work alone. DNA and RNA are chains of four letters (A, C, G and T or U) that store and carry genetic information. Ligands are small molecules, such as drugs, sugars or metal ions, that bind to proteins. Boltz-2 can fold all of them together.",
		courses: FULL,
	},
	{
		id: "chains",
		title: "Your chains",
		body: "This list holds what you want to fold. One protein is one chain. Add more chains to fold a complex, such as two proteins that bind, or a protein with DNA or a drug-like ligand.",
		courses: ALL,
		target: "chains",
	},
	{
		id: "add-chain",
		title: "Add a sequence",
		body: "Paste a sequence or a FASTA file here and press +. To follow along with something known to work, add ubiquitin, a small human protein.",
		courses: ALL,
		target: "add-chain",
		offersExample: true,
	},
	{
		id: "msa",
		title: "Evolution as a hint: the MSA",
		body: "Your protein has relatives in other species. Lining up their sequences gives a multiple sequence alignment, or MSA. Positions that change together over evolution are usually touching in the folded shape, which tells the model a lot. Without one (single-sequence mode) the model only has your letters: faster, but less sure, above all for large proteins.",
		courses: BEGINNERS,
		target: "msa",
	},
	{
		id: "msa-privacy",
		title: "Should I turn the MSA on?",
		body: "Usually, yes: \"Use an MMseqs2 MSA\" builds one for you and the prediction gets more reliable. Your fold-server sends the sequence to the MSA server its admin set up, so ask them where that is before you use it for sequences that must stay secret.",
		courses: BEGINNERS,
		target: "msa",
	},
	{
		id: "search",
		title: "Find a known protein",
		body: "Search UniProt, the public catalogue of proteins, by name, gene or accession to add a protein without copying its letters.",
		courses: ALL,
		target: "search",
	},
	{
		id: "predict",
		title: "Predict",
		body: "Pick a model and queue the job on your fold-server. Boltz-2 is the default and handles proteins, DNA, RNA and ligands. How long a job takes depends on the server's hardware and queue.",
		courses: ALL,
		target: "predict",
	},
	{
		id: "viewer",
		title: "Read the result",
		body: "Drag to turn the structure and scroll to zoom. The colour is the model's confidence for each residue, called pLDDT: blue parts are reliable, yellow and orange parts are guesses. Loose ends are often orange; that is normal, because they really are floppy.",
		courses: ALL,
		target: "viewer",
	},
	{
		id: "pae",
		title: "Confidence between parts: PAE",
		body: "pLDDT says how sure the model is about each residue on its own. The PAE map, under the structure after a prediction, says how sure it is about where one part sits relative to another. Dark blocks on the diagonal are well-placed domains; dark blocks off it mean two parts or two chains are confidently placed against each other.",
		courses: FULL,
		target: "viewer",
	},
	{
		id: "ptm",
		title: "One-number summaries",
		body: "pTM scores the whole fold from 0 to 1; above about 0.5 the overall shape is probably right. ipTM does the same for the contacts between chains in a complex: above about 0.8 the interface is trustworthy, below 0.6 treat it with care.",
		courses: FULL,
		target: "viewer",
	},
	{
		id: "hypothesis",
		title: "A prediction is a hypothesis",
		body: "Models are very good at shapes like ones solved before, and weaker at brand-new folds, flexible regions and the effect of a single mutation. Treat a prediction as a strong guess to test, not as a measurement.",
		courses: FULL,
	},
	{
		id: "jobs",
		title: "Your jobs",
		body: "Every job runs on a fold-server you or your organization host, so sequences stay where you send them. Connect one in Settings under Fold servers, then open finished jobs here.",
		courses: ALL,
		target: "jobs",
	},
	{
		id: "menus",
		title: "Everything else",
		body: "Imports, downloads, batch screens, constraints, templates and viewer options are in these menus. Help brings this guide back whenever you want it.",
		courses: ALL,
		target: "menus",
	},
];

/**
 * Narrows an unknown value to a course.
 * @param value A query-string value.
 * @returns The course it names, or `null` for anything else.
 */
export function parseCourse(value: unknown): Course | null {
	return value === "full" || value === "lite" || value === "app" ? value : null;
}

/**
 * Picks the tour steps for a course.
 * @param course The course to run.
 * @returns The steps of that course, in order.
 */
export function tourSteps(course: Course): TourStep[] {
	return TOUR_STEPS.filter((step) => step.courses.includes(course));
}
