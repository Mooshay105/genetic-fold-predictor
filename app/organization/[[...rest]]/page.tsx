import type { Metadata } from "next";
import { OrganizationScreen } from "../../components/settings-screen";

export const metadata: Metadata = {
	title: "Organization - Genetic Fold Predictor",
};

export default function Organization() {
	return <OrganizationScreen />;
}
