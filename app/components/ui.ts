export const control =
	"border border-line/60 rounded-lg px-2 py-1 max-md:min-h-10 bg-background disabled:opacity-40 disabled:cursor-not-allowed";
export const viewerControlSize = "min-h-8 max-md:min-h-10 text-sm";
export const button = `${control} hover:bg-line/10 active:bg-line/20 whitespace-nowrap cursor-pointer`;
export const primaryButton =
	"rounded-lg px-3 py-1.5 max-md:min-h-10 bg-line text-background font-bold hover:bg-line/85 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap";
export const quietLink = "underline text-secondary-font-color hover:text-font-color cursor-pointer";
export const dialogClass =
	"m-auto max-h-[85vh] max-md:max-h-[calc(100dvh-1rem)] overflow-hidden border-2 border-line rounded-2xl bg-background text-font-color p-0 backdrop:bg-black/70";
export const smallControl = `${control} text-sm`;
export const smallButton = `${button} text-sm`;
export function tabButton(active: boolean): string {
	return `border border-line/60 rounded-lg px-2.5 py-1 max-md:min-h-10 text-sm cursor-pointer ${active ? "bg-line text-background font-bold" : "hover:bg-line/10"}`;
}
