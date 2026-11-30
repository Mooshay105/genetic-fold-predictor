import { expect, test } from "bun:test";
import { invalidResidues } from "./chains";
import { EXAMPLE_PROTEIN, TOUR_STEPS, tourSteps } from "./tour";

test("beginners get every step, science first", () => {
	const steps = tourSteps("learner");
	expect(steps).toEqual(TOUR_STEPS);
	expect(steps[0].science).toBe(true);
});

test("scientists get only the app steps", () => {
	const steps = tourSteps("scientist");
	expect(steps.length).toBeGreaterThan(0);
	expect(steps.some((step) => step.science)).toBe(false);
	expect(steps.length).toBe(TOUR_STEPS.filter((step) => !step.science).length);
});

test("experts get no tour", () => {
	expect(tourSteps("expert")).toEqual([]);
});

test("step ids are unique and one step offers the example", () => {
	expect(new Set(TOUR_STEPS.map((step) => step.id)).size).toBe(TOUR_STEPS.length);
	expect(TOUR_STEPS.filter((step) => step.offersExample).length).toBe(1);
});

test("the example protein is valid ubiquitin", () => {
	expect(EXAMPLE_PROTEIN.sequence.length).toBe(76);
	expect(invalidResidues("protein", EXAMPLE_PROTEIN.sequence)).toEqual([]);
});
