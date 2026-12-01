interface Mol3DAtom {
	chain?: string;
	resn?: string;
	resi?: number;
	atom?: string;
	b?: number;
	hetflag?: boolean;
	x: number;
	y: number;
	z: number;
}

interface Mol3DModel {
	selectedAtoms(sel: object): Mol3DAtom[];
}

interface Mol3DViewer {
	pngURI(): string;
	addModel(data: string, format: string): Mol3DModel;
	setStyle(sel: object, style: object): void;
	addStyle(sel: object, style: object): void;
	setHoverable(
		sel: object,
		enable: boolean,
		onHover?: (atom: Mol3DAtom) => void,
		onUnhover?: (atom: Mol3DAtom) => void,
	): void;
	setClickable(
		sel: object,
		enable: boolean,
		onClick?: (atom: Mol3DAtom) => void,
	): void;
	addSurface(type: number | string, style: object, atomsel?: object): void;
	removeAllSurfaces(): void;
	addLine(spec: {
		start: { x: number; y: number; z: number };
		end: { x: number; y: number; z: number };
		dashed?: boolean;
		color?: string;
		linewidth?: number;
	}): void;
	addLabel(
		text: string,
		options: {
			position: { x: number; y: number; z: number };
			fontSize?: number;
			fontColor?: string;
			backgroundColor?: string;
			backgroundOpacity?: number;
		},
	): void;
	removeAllShapes(): void;
	removeAllLabels(): void;
	zoomTo(sel?: object, animationDuration?: number): void;
	render(): void;
	resize(): void;
	spin(axis: boolean | string): void;
	clear(): void;
}
