import type { Metadata } from "next";
import { SettingsScreen } from "../../components/settings-screen";

export const metadata: Metadata = {
	title: "Settings - Genetic Fold Predictor",
};

export default function Settings() {
	return <SettingsScreen />;
}
