"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronIcon } from "./icons";

const CloseContext = createContext<() => void>(() => {});

const itemClass =
	"w-full text-left flex flex-row items-center justify-between gap-6 rounded-md px-2.5 py-2.5 md:py-1.5 hover:bg-line/10 focus-visible:bg-line/10 focus-visible:outline-none disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap";

export function Menu({ label, children }: { label: string; children: React.ReactNode }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const id = useId();

	useLayoutEffect(() => {
		const list = listRef.current;
		if (!open || !list) return;
		const position = () => {
			list.style.left = "";
			const overflow = list.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
			if (overflow > 0) list.style.left = `${-overflow}px`;
		};
		position();
		window.addEventListener("resize", position);
		return () => window.removeEventListener("resize", position);
	}, [open]);

	useEffect(() => {
		if (!open) return;
		listRef.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled), [role=menuitemcheckbox]:not(:disabled)")?.focus();
		const onPointer = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointer);
		return () => document.removeEventListener("pointerdown", onPointer);
	}, [open]);

	const onKeyDown = (event: React.KeyboardEvent) => {
		if (event.key === "Escape") {
			setOpen(false);
			rootRef.current?.querySelector<HTMLElement>("button")?.focus();
			return;
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		const items = Array.from(
			listRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [],
		);
		if (items.length === 0) return;
		event.preventDefault();
		const at = items.indexOf(document.activeElement as HTMLElement);
		const next = event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
		items[next].focus();
	};

	return (
		<div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
			<button
				type="button"
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
				className={`flex flex-row items-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-1.5 md:py-1 max-md:min-h-10 cursor-pointer hover:bg-line/10 ${open ? "bg-line/10" : ""}`}
			>
				{label}
				<ChevronIcon />
			</button>
			{open && (
				<div
					ref={listRef}
					id={id}
					role="menu"
					aria-label={label}
					className="absolute left-0 top-full mt-1 z-40 min-w-60 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-7rem)] overflow-y-auto flex flex-col p-1 rounded-xl border border-line/60 bg-raised shadow-[0_12px_32px_rgba(0,0,0,0.6)]"
				>
					<CloseContext.Provider value={() => setOpen(false)}>{children}</CloseContext.Provider>
				</div>
			)}
		</div>
	);
}

export function MenuItem({
	onSelect,
	disabled,
	hint,
	children,
}: {
	onSelect: () => void;
	disabled?: boolean;
	hint?: string;
	children: React.ReactNode;
}) {
	const close = useContext(CloseContext);
	return (
		<button
			type="button"
			role="menuitem"
			disabled={disabled}
			onClick={() => {
				close();
				onSelect();
			}}
			className={itemClass}
		>
			<span>{children}</span>
			{hint && <span className="text-secondary-font-color text-sm">{hint}</span>}
		</button>
	);
}

export function MenuCheckbox({
	checked,
	onChange,
	disabled,
	children,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	disabled?: boolean;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			role="menuitemcheckbox"
			aria-checked={checked}
			disabled={disabled}
			onClick={() => onChange(!checked)}
			className={itemClass}
		>
			<span>{children}</span>
			<span
				aria-hidden
				className={`w-4 h-4 rounded border border-line/70 flex items-center justify-center text-xs ${checked ? "bg-line text-background" : ""}`}
			>
				{checked ? "✓" : ""}
			</span>
		</button>
	);
}

export function MenuLink({ href, external, children }: { href: string; external?: boolean; children: React.ReactNode }) {
	const close = useContext(CloseContext);
	if (external) {
		return (
			<a role="menuitem" href={href} target="_blank" rel="noreferrer" onClick={close} className={itemClass}>
				{children}
			</a>
		);
	}
	return (
		<Link role="menuitem" href={href} onClick={close} className={itemClass}>
			{children}
		</Link>
	);
}

export function MenuSeparator() {
	return <div role="separator" className="my-1 border-t border-line/20" />;
}
