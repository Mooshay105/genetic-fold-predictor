"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { button, dialogClass, primaryButton } from "./ui";
import { useModal } from "./use-modal";
import { EXPERIENCES, Experience } from "@/utils/preferences";
import { COURSES, Course, TourStep } from "@/utils/tour";

const choiceClass = (selected: boolean) =>
	`text-left rounded-xl border-2 px-4 py-3 cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
		selected ? "border-line bg-line/10" : "border-line/30 hover:border-line/70"
	}`;

export function ExperienceChoices({
	value,
	onChoose,
	disabled,
}: {
	value?: Experience | null;
	onChoose: (experience: Experience) => void;
	disabled?: boolean;
}) {
	return (
		<div role="radiogroup" aria-label="How much guidance you want" className="flex flex-col gap-2">
			{(Object.entries(EXPERIENCES) as [Experience, (typeof EXPERIENCES)[Experience]][]).map(([key, choice]) => (
				<button
					key={key}
					type="button"
					role="radio"
					aria-checked={value === key}
					disabled={disabled}
					onClick={() => onChoose(key)}
					className={choiceClass(value === key)}
				>
					<span className="block text-lg font-bold">{choice.title}</span>
					<span className="block text-secondary-font-color">{choice.description}</span>
				</button>
			))}
		</div>
	);
}

function CourseChoices({ onChoose }: { onChoose: (course: Course) => void }) {
	return (
		<div className="flex flex-col gap-2">
			{(Object.entries(COURSES) as [Exclude<Course, "app">, (typeof COURSES)["full"]][]).map(([key, course]) => (
				<button key={key} type="button" onClick={() => onChoose(key)} className={choiceClass(false)}>
					<span className="block text-lg font-bold">{course.title}</span>
					<span className="block text-secondary-font-color">{course.description}</span>
				</button>
			))}
		</div>
	);
}

export function WelcomeDialog({
	name,
	onChoose,
	onClose,
}: {
	name?: string | null;
	onChoose: (experience: Experience, course: Course | null) => void;
	onClose: () => void;
}) {
	const [modalRef] = useModal(true, onClose);
	const [askCourse, setAskCourse] = useState(false);

	return (
		<dialog ref={modalRef} aria-labelledby="welcome-title" className={`${dialogClass} w-[min(34rem,calc(100vw-2rem))]`}>
			<div className="flex flex-col gap-4 p-5 overflow-y-auto max-h-[calc(100dvh-1rem)]">
				{askCourse ? (
					<>
						<div>
							<h2 id="welcome-title" className="text-2xl font-bold">
								How deep should we go?
							</h2>
							<p className="text-secondary-font-color">Both end with a tour of the app. You can take the other one later from Help.</p>
						</div>
						<CourseChoices onChoose={(course) => onChoose("learner", course)} />
						<button type="button" onClick={() => setAskCourse(false)} className="self-start underline text-secondary-font-color hover:text-font-color cursor-pointer max-md:py-2">
							Back
						</button>
					</>
				) : (
					<>
						<div>
							<h2 id="welcome-title" className="text-2xl font-bold">
								{name ? `Welcome, ${name}.` : "Welcome."}
							</h2>
							<p className="text-secondary-font-color">Choose how much guidance you’d like. You can change this later in Settings.</p>
						</div>
						<p className="text-amber-200">New predictions are paused. You can try a tour, explore the viewer and open existing results.</p>
						<ExperienceChoices
							onChoose={(experience) => {
								if (experience === "learner") setAskCourse(true);
								else onChoose(experience, experience === "scientist" ? "app" : null);
							}}
						/>
					</>
				)}
			</div>
		</dialog>
	);
}

export function CourseDialog({ onChoose, onClose }: { onChoose: (course: Course) => void; onClose: () => void }) {
	const [modalRef, onBackdropClick] = useModal(true, onClose);
	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			aria-labelledby="course-title"
			className={`${dialogClass} w-[min(34rem,calc(100vw-2rem))]`}
		>
			<div className="flex flex-col gap-4 p-5 overflow-y-auto max-h-[calc(100dvh-1rem)]">
				<div>
					<h2 id="course-title" className="text-2xl font-bold">
						Learn protein folding
					</h2>
					<p className="text-secondary-font-color">Both end with a tour of the app.</p>
				</div>
				<CourseChoices onChoose={onChoose} />
				<button type="button" onClick={onClose} className={`${button} self-end`}>
					Not now
				</button>
			</div>
		</dialog>
	);
}

type Box = { top: number; left: number; width: number; height: number };

const PAD = 8;
const GAP = 16;
const EDGE = 4;
const CARD_WIDTH = 384;

function placeCard(target: Box | null, card: { width: number; height: number }) {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	if (vw < 640) {
		if (target && target.top + target.height / 2 > vh / 2) {
			return { left: 12, top: 12 };
		}
		return { left: 12, top: Math.max(12, vh - card.height - 12) };
	}
	const clampTop = (top: number) => Math.min(Math.max(12, top), vh - card.height - 12);
	const clampLeft = (left: number) => Math.min(Math.max(12, left), vw - card.width - 12);
	if (!target) return { left: (vw - card.width) / 2, top: clampTop((vh - card.height) / 2) };
	const right = target.left + target.width + GAP;
	if (right + card.width <= vw - 12) return { left: right, top: clampTop(target.top) };
	const left = target.left - GAP - card.width;
	if (left >= 12) return { left, top: clampTop(target.top) };
	const below = target.top + target.height + GAP;
	if (below + card.height <= vh - 12) return { left: clampLeft(target.left), top: below };
	const above = target.top - GAP - card.height;
	if (above >= 12) return { left: clampLeft(target.left), top: above };
	return { left: clampLeft(target.left + target.width - card.width - GAP), top: clampTop(target.top + target.height - card.height - GAP) };
}

function clampToViewport(rect: DOMRect): Box {
	const top = Math.max(EDGE, rect.top - PAD);
	const left = Math.max(EDGE, rect.left - PAD);
	const bottom = Math.min(window.innerHeight - EDGE, rect.bottom + PAD);
	const right = Math.min(window.innerWidth - EDGE, rect.right + PAD);
	return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function TourCard({
	steps,
	index,
	onIndex,
	onClose,
	onExample,
}: {
	steps: TourStep[];
	index: number;
	onIndex: (index: number) => void;
	onClose: () => void;
	onExample: () => void;
}) {
	const step = steps[index];
	const last = index === steps.length - 1;
	const cardRef = useRef<HTMLElement>(null);
	const [layout, setLayout] = useState<{ hole: Box | null; card: { left: number; top: number } } | null>(null);

	useLayoutEffect(() => {
		if (!step) return;
		let frame = 0;
		const measure = () => {
			const element = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
			const rect = element?.getBoundingClientRect();
			const hole = rect && rect.width > 0 && rect.height > 0 ? clampToViewport(rect) : null;
			const card = cardRef.current?.getBoundingClientRect();
			setLayout({ hole, card: placeCard(hole, { width: card?.width ?? CARD_WIDTH, height: card?.height ?? 240 }) });
		};
		const schedule = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(measure);
		};
		const element = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
		element?.scrollIntoView({ block: window.innerWidth < 640 ? "center" : "nearest" });
		measure();
		const observer = new ResizeObserver(schedule);
		if (element) observer.observe(element);
		if (cardRef.current) observer.observe(cardRef.current);
		const mutations = new MutationObserver(schedule);
		mutations.observe(document.body, { childList: true, subtree: true });
		window.addEventListener("resize", schedule);
		window.addEventListener("scroll", schedule, true);
		return () => {
			mutations.disconnect();
			cancelAnimationFrame(frame);
			observer.disconnect();
			window.removeEventListener("resize", schedule);
			window.removeEventListener("scroll", schedule, true);
		};
	}, [step]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!event.defaultPrevented && event.key === "Escape" && !document.querySelector("[role=menu], dialog[open], .cl-modalBackdrop, [aria-modal=true]")) onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	if (!step) return null;
	const hole = layout?.hole ?? null;

	return (
		<>
			<div
				aria-hidden
				className="fixed z-40 pointer-events-none rounded-2xl motion-safe:transition-[top,left,width,height] motion-safe:duration-300 ease-out"
				style={
					hole
						? { ...hole, boxShadow: "0 0 0 2px rgba(255, 251, 235, 0.55), 0 0 0 200vmax rgba(0, 0, 0, 0.68)" }
						: { top: "50%", left: "50%", width: 0, height: 0, boxShadow: "0 0 0 200vmax rgba(0, 0, 0, 0.68)" }
				}
			/>
			<section
				ref={cardRef}
				role="dialog"
				aria-modal="false"
				aria-labelledby="tour-title"
				aria-live="polite"
				style={layout ? { left: layout.card.left, top: layout.card.top } : { visibility: "hidden" }}
				className="fixed z-50 w-[min(24rem,calc(100vw-24px))] max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl border-2 border-line bg-raised p-4 flex flex-col gap-2 shadow-[0_16px_40px_rgba(0,0,0,0.7)] motion-safe:transition-[top,left] motion-safe:duration-300 ease-out"
			>
				<div className="flex flex-row items-baseline justify-between gap-2">
					<h2 id="tour-title" className="text-lg font-bold">
						{step.title}
					</h2>
					<span className="text-secondary-font-color text-sm whitespace-nowrap">
						{index + 1} of {steps.length}
					</span>
				</div>
				<div aria-hidden className="h-1 rounded-full bg-line/15 overflow-hidden">
					<div className="h-full bg-line rounded-full" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
				</div>
				<p>{step.body}</p>
				{step.offersExample && (
					<button type="button" onClick={onExample} className={`${button} self-start`}>
						Add ubiquitin
					</button>
				)}
				<div className="flex flex-row items-center gap-2 pt-1">
					<button type="button" onClick={onClose} className="underline text-secondary-font-color hover:text-font-color cursor-pointer max-md:py-2">
						End tour
					</button>
					<div className="ml-auto flex flex-row gap-2">
						{index > 0 && (
							<button type="button" onClick={() => onIndex(index - 1)} className={button}>
								Back
							</button>
						)}
						<button type="button" autoFocus onClick={() => (last ? onClose() : onIndex(index + 1))} className={primaryButton}>
							{last ? "Done" : "Next"}
						</button>
					</div>
				</div>
			</section>
		</>
	);
}
