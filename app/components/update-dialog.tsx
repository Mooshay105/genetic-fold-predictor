"use client";

import { button, dialogClass, primaryButton } from "./ui";
import { useModal } from "./use-modal";
import { SiteVersionState } from "./use-site-version";

export function UpdateDialog({ site }: { site: SiteVersionState }) {
	const [modalRef, onBackdropClick] = useModal(site.updateReady, site.dismissUpdate);

	return (
		<dialog ref={modalRef} onClick={onBackdropClick} className={`${dialogClass} w-[min(28rem,calc(100vw-2rem))]`}>
			<div className="flex flex-col gap-3 p-4 overflow-y-auto max-h-[calc(100dvh-1rem)]">
				<h2 className="text-xl font-bold">Update available</h2>
				<p>
					A new version of Genetic Fold Predictor is out. Refresh the page to use it. Your result was saved in Jobs under Cloud runs in this browser. Download any other unsaved work before refreshing.
				</p>
				<div className="flex flex-row flex-wrap justify-end gap-2">
					<button type="button" onClick={site.dismissUpdate} className={button}>
						Later
					</button>
					<button type="button" data-autofocus onClick={() => window.location.reload()} className={primaryButton}>
						Refresh
					</button>
				</div>
			</div>
		</dialog>
	);
}
