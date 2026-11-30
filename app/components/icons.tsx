function Svg({ children, size = 20 }: { children: React.ReactNode; size?: number }) {
	return (
		<svg
			viewBox="0 0 24 24"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden
		>
			{children}
		</svg>
	);
}

export function CrossIcon() {
	return (
		<Svg>
			<path d="M6 6L18 18M6 18L18 6" />
		</Svg>
	);
}

export function PlusIcon() {
	return (
		<Svg>
			<path d="M12 5V19M5 12H19" />
		</Svg>
	);
}

export function SearchIcon() {
	return (
		<Svg>
			<circle cx="11" cy="11" r="6.5" />
			<path d="M16 16L20.5 20.5" />
		</Svg>
	);
}

export function SlidersIcon() {
	return (
		<Svg size={16}>
			<path d="M4 7H14M18 7H20M4 17H8M12 17H20" />
			<circle cx="16" cy="7" r="2" />
			<circle cx="10" cy="17" r="2" />
		</Svg>
	);
}

export function ServerIcon() {
	return (
		<Svg size={16}>
			<rect x="4" y="4" width="16" height="7" rx="1.5" />
			<rect x="4" y="13" width="16" height="7" rx="1.5" />
			<path d="M8 7.5H8.01M8 16.5H8.01" />
		</Svg>
	);
}

export function PeopleIcon() {
	return (
		<Svg size={16}>
			<circle cx="9" cy="8" r="3.5" />
			<path d="M2.5 20C3 16.5 5.5 14.5 9 14.5S15 16.5 15.5 20" />
			<path d="M16 4.8A3.5 3.5 0 0 1 16 11.2M18 14.8C20 15.5 21.2 17.4 21.5 20" />
		</Svg>
	);
}

export function ChevronIcon() {
	return (
		<Svg size={14}>
			<path d="M6 9L12 15L18 9" />
		</Svg>
	);
}

export function HelixMark({ size = 28 }: { size?: number }) {
	return (
		<svg viewBox="0 0 32 32" width={size} height={size} aria-hidden fill="none" strokeLinecap="round">
			<path d="M8 4C8 12 24 12 24 20S8 28 8 28" stroke="currentColor" strokeWidth="2.6" />
			<path d="M24 4C24 12 8 12 8 20S24 28 24 28" stroke="currentColor" strokeOpacity="0.45" strokeWidth="2.6" />
			<path d="M10.5 8H21.5M10.5 24H21.5M12 16H20" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.8" />
		</svg>
	);
}
