import Image from "next/image";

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

export function ChevronIcon() {
	return (
		<Svg size={14}>
			<path d="M6 9L12 15L18 9" />
		</Svg>
	);
}

export function Logo({ size = 32 }: { size?: number }) {
	return <Image src="/icon.svg" alt="" width={size} height={size} unoptimized priority className="shrink-0" />;
}
