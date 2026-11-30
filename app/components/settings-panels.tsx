"use client";

import { OrganizationSwitcher, useClerk, useUser } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAccountDialogs } from "./account-dialogs";
import { useFont } from "./font";
import { ServerIcon } from "./icons";
import { OrgServersPanel } from "./org-servers-panel";
import { ExperienceChoices } from "./tour";
import { button, control } from "./ui";
import { useFoldServer } from "./use-fold-server";
import { useLocalOnly } from "./use-local-only";
import { SERVER_GUIDE_URL } from "@/utils/fold-server-api";
import { FONTS, Font, readPreferences } from "@/utils/preferences";
import { Course } from "@/utils/tour";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
	return (
		<section className="flex flex-col gap-3 py-5 first:pt-0 border-b border-line/20 last:border-b-0">
			<div>
				<h2 className="text-lg font-bold">{title}</h2>
				{description && <p className="text-secondary-font-color">{description}</p>}
			</div>
			{children}
		</section>
	);
}

export function PreferencesPanel() {
	const { font, setFont } = useFont();
	const { user } = useUser();
	const experience = user ? readPreferences(user.unsafeMetadata).experience : null;
	const [saving, setSaving] = useState(false);
	const router = useRouter();
	const clerk = useClerk();
	const { close } = useAccountDialogs();
	const startTour = (course: Course) => {
		close();
		clerk.closeUserProfile();
		router.push(`/?tour=${course}`);
	};
	const [message, setMessage] = useState("");

	const saveExperience = async (next: typeof experience) => {
		if (!user || !next) return;
		setSaving(true);
		setMessage("");
		try {
			await user.update({ unsafeMetadata: { ...user.unsafeMetadata, experience: next } });
		} catch {
			setMessage("Could not save. Check your connection and try again.");
		}
		setSaving(false);
	};

	return (
		<div className="flex flex-col">
			<Section title="Font" description="Used across the whole site, including this page.">
				<div role="radiogroup" aria-label="Font" className="grid gap-2 sm:grid-cols-2">
					{(Object.entries(FONTS) as [Font, (typeof FONTS)[Font]][]).map(([key, option]) => (
						<button
							key={key}
							type="button"
							role="radio"
							aria-checked={font === key}
							onClick={() => setFont(key).catch(() => setMessage("Could not save your font to your account."))}
							className={`text-left rounded-xl border-2 px-3 py-2 cursor-pointer ${
								font === key ? "border-line bg-line/10" : "border-line/30 hover:border-line/70"
							}`}
						>
							<span className="block font-bold" style={{ fontFamily: option.stack }}>
								{option.label}
							</span>
							<span className="block text-secondary-font-color text-sm" style={{ fontFamily: option.stack }}>
								{option.description}
							</span>
						</button>
					))}
				</div>
			</Section>

			{user && (
				<Section
					title="Guidance"
					description="What you picked when you signed up. Changing it does not start a tour; use the buttons below for that."
				>
					<ExperienceChoices value={experience} onChoose={saveExperience} disabled={saving} />
					<div className="flex flex-row flex-wrap gap-2">
						<button type="button" onClick={() => startTour("app")} className={button}>
							Take the app tour
						</button>
						<button type="button" onClick={() => startTour("lite")} className={button}>
							Short folding course
						</button>
						<button type="button" onClick={() => startTour("full")} className={button}>
							Full folding course
						</button>
					</div>
				</Section>
			)}
			{message && (
				<p role="alert" className="text-red-400">
					{message}
				</p>
			)}
		</div>
	);
}

export function FoldServerPanel() {
	const server = useFoldServer();
	const [localOnly, setLocalOnly] = useLocalOnly();
	const [link, setLink] = useState("");
	const { isSignedIn } = useUser();
	const { openOrganization } = useAccountDialogs();

	return (
		<div className="flex flex-col">
			<Section
				title="Private mode"
				description="Never send sequences to NVIDIA's hosted model. Every job then runs on the fold-server below."
			>
				<label className="flex flex-row items-center gap-2 cursor-pointer self-start">
					<input
						type="checkbox"
						checked={localOnly}
						onChange={(event) => setLocalOnly(event.target.checked)}
						className="w-4 h-4 accent-line"
					/>
					Keep my sequences on my own server
				</label>
			</Section>

			<Section
				title="Your fold-server"
				description="Used for jobs that are too big for NVIDIA's hosted model, for batch screens, and for everything in private mode. This choice is saved in this browser."
			>
				{server.orgServers.length > 0 && (
					<label className="flex flex-col gap-1">
						<span className="text-secondary-font-color text-sm">Your organization&apos;s servers</span>
						<select
							value={server.orgServer?.id ?? ""}
							onChange={(event) => event.target.value && server.selectOrgServer(event.target.value)}
							className={`${control} py-1.5`}
						>
							<option value="">Choose a server...</option>
							{server.orgServers.map((item) => (
								<option key={item.id} value={item.id}>
									{item.name}
								</option>
							))}
						</select>
					</label>
				)}

				{server.connection === null ? (
					<form
						className="flex flex-col gap-2"
						onSubmit={async (event) => {
							event.preventDefault();
							if (await server.connect(link)) setLink("");
						}}
					>
						<label className="flex flex-col gap-1">
							<span className="text-secondary-font-color text-sm">
								{server.orgServers.length > 0 ? "Or paste a link to your own server" : "Paste the link that fold-server start prints"}
							</span>
							<div className="flex flex-row gap-2">
								<input
									type="url"
									value={link}
									onChange={(event) => setLink(event.target.value)}
									placeholder="http://localhost:8765/#token=..."
									className={`${control} flex-1 min-w-0 py-1.5`}
								/>
								<button type="submit" disabled={server.checking || link.trim() === ""} className={button}>
									{server.checking ? "Connecting..." : "Connect"}
								</button>
							</div>
						</label>
						<p className="text-secondary-font-color text-sm">
							No server yet?{" "}
							<a href={SERVER_GUIDE_URL} target="_blank" rel="noreferrer" className="underline hover:text-font-color">
								Read the setup guide
							</a>
							.
						</p>
					</form>
				) : (
					<div className="flex flex-row flex-wrap items-center gap-2">
						<span className={`w-2.5 h-2.5 rounded-full ${server.info ? "bg-green-400" : "bg-red-400"}`} aria-hidden />
						<span className="flex-1 min-w-0 [overflow-wrap:anywhere]">
							{server.orgServer?.name ?? server.connection.url}
							<span className="text-secondary-font-color">
								{server.info
									? `, fold-server ${server.info.version}, ${server.info.queued} queued, ${server.info.running} running`
									: ", not reachable from this browser"}
							</span>
						</span>
						<button type="button" onClick={() => server.refresh()} disabled={server.checking} className={button}>
							Check again
						</button>
						<button type="button" onClick={server.disconnect} className={button}>
							Disconnect
						</button>
					</div>
				)}
				{server.status && (
					<p role="alert" className="text-red-400 text-sm [overflow-wrap:anywhere]">
						{server.status}
					</p>
				)}
			</Section>

			{isSignedIn && (
				<Section
					title="Organization"
					description="Members of an organization share its fold-servers without needing the server's link. Admins add and manage them in the organization's settings."
				>
					<div className="flex flex-row flex-wrap items-center gap-3">
						<OrganizationSwitcher
							hidePersonal
							afterSelectOrganizationUrl={() => window.location.pathname}
							afterCreateOrganizationUrl={() => window.location.pathname}
						>
							<OrganizationSwitcher.OrganizationProfilePage label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
								<OrgServersPanel />
							</OrganizationSwitcher.OrganizationProfilePage>
							<OrganizationSwitcher.OrganizationProfilePage label="general" />
							<OrganizationSwitcher.OrganizationProfilePage label="members" />
						</OrganizationSwitcher>
						<button type="button" onClick={openOrganization} className={button}>
							Manage organization servers
						</button>
					</div>
				</Section>
			)}
		</div>
	);
}
