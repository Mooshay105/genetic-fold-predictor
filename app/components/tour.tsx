"use client";

import { useEffect } from "react";
import { button, dialogClass, primaryButton } from "./ui";
import { useModal } from "./use-modal";
import { EXPERIENCES, Experience } from "@/utils/preferences";
import { TourStep } from "@/utils/tour";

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
					className={`text-left rounded-xl border-2 px-4 py-3 cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
						value === key ? "border-line bg-line/10" : "border-line/30 hover:border-line/70"
					}`}
				>
					<span className="block text-lg font-bold">{choice.title}</span>
					<span className="block text-secondary-font-color">{choice.description}</span>
				</button>
			))}
		</div>
	);
}

export function WelcomeDialog({ name, onChoose, onClose }: { name?: string | null; onChoose: (experience: Experience) => void; onClose: () => void }) {
	const [modalRef] = useModal(true, onClose);
	return (
		<dialog ref={modalRef} aria-labelledby="welcome-title" className={`${dialogClass} w-[min(34rem,calc(100vw-2rem))]`}>
			<div className="flex flex-col gap-4 p-5">
				<div>
					<h2 id="welcome-title" className="text-2xl font-bold">
						{name ? `Welcome, ${name}.` : "Welcome."}
					</h2>
					<p className="text-secondary-font-color">How should we get you started? You can change this later in Settings.</p>
				</div>
				<ExperienceChoices onChoose={onChoose} />
			</div>
		</dialog>
	);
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

	useEffect(() => {
		if (!step?.target) return;
		const element = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
		if (!element) return;
		element.setAttribute("data-tour-active", "");
		const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		element.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
		return () => element.removeAttribute("data-tour-active");
	}, [step]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	if (!step) return null;

	return (
		<section
			role="dialog"
			aria-modal="false"
			aria-labelledby="tour-title"
			aria-live="polite"
			className="fixed z-50 bottom-3 right-3 left-3 sm:left-auto sm:w-[24rem] rounded-2xl border-2 border-line bg-raised p-4 flex flex-col gap-2 shadow-[0_16px_40px_rgba(0,0,0,0.7)]"
		>
			<div className="flex flex-row items-baseline justify-between gap-2">
				<h2 id="tour-title" className="text-lg font-bold">
					{step.title}
				</h2>
				<span className="text-secondary-font-color text-sm whitespace-nowrap">
					{index + 1} of {steps.length}
				</span>
			</div>
			<p>{step.body}</p>
			{step.offersExample && (
				<button type="button" onClick={onExample} className={`${button} self-start`}>
					Add ubiquitin
				</button>
			)}
			<div className="flex flex-row items-center gap-2 pt-1">
				<button type="button" onClick={onClose} className="underline text-secondary-font-color hover:text-font-color cursor-pointer">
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
	);
}
