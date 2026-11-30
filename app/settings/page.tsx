import type { Metadata } from "next";
import { ThemedPage } from "../components/themed-page";
import { SettingsView } from "../components/settings-view";

export const metadata: Metadata = {
	title: "Settings - Genetic Fold Predictor",
};

export default function Settings() {
	return (
		<ThemedPage title="Settings">
			<SettingsView />
		</ThemedPage>
	);
}
