import { expect, test } from "bun:test";
import { invalidResidues } from "./chains";
import { COURSES, EXAMPLE_PROTEIN, TOUR_STEPS, parseCourse, tourSteps } from "./tour";

test("the full course has every step, in order", () => {
	expect(tourSteps("full")).toEqual(TOUR_STEPS);
});

test("the short course is a subset of the full one that still teaches MSAs", () => {
	const lite = tourSteps("lite");
	expect(lite.length).toBeLessThan(TOUR_STEPS.length);
	expect(lite.map((step) => step.id)).toContain("msa");
	expect(lite.map((step) => step.id)).not.toContain("pae");
	for (const step of lite) expect(step.courses).toContain("full");
});

test("the app tour skips the science", () => {
	const ids = tourSteps("app").map((step) => step.id);
	expect(ids).toContain("predict");
	expect(ids).not.toContain("chains-of-letters");
	expect(ids).not.toContain("msa");
});

test("course descriptions roughly match their length", () => {
	expect(COURSES.lite.description).toContain(`About ${tourSteps("lite").length} steps`);
	expect(COURSES.full.description).toContain(`About ${tourSteps("full").length} steps`);
});

test("parseCourse accepts the three courses and nothing else", () => {
	expect(parseCourse("full")).toBe("full");
	expect(parseCourse("lite")).toBe("lite");
	expect(parseCourse("app")).toBe("app");
	expect(parseCourse("learner")).toBeNull();
	expect(parseCourse(null)).toBeNull();
});

test("step ids are unique and one step offers the example", () => {
	expect(new Set(TOUR_STEPS.map((step) => step.id)).size).toBe(TOUR_STEPS.length);
	expect(TOUR_STEPS.filter((step) => step.offersExample).length).toBe(1);
});

test("the example protein is valid ubiquitin", () => {
	expect(EXAMPLE_PROTEIN.sequence.length).toBe(76);
	expect(invalidResidues("protein", EXAMPLE_PROTEIN.sequence)).toEqual([]);
});
