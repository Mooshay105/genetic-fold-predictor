"use client";

import { useUser } from "@clerk/nextjs";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { TourCard, WelcomeDialog } from "./tour";
import { usePredictor } from "./use-predictor";
import { Workbench } from "./workbench";
import { Experience, parseExperience, readPreferences } from "@/utils/preferences";
import { EXAMPLE_PROTEIN, TourStep, tourSteps } from "@/utils/tour";

export function App() {
	const predictor = usePredictor();
	const { isLoaded, user } = useUser();
	const router = useRouter();
	const pathname = usePathname();
	const tourParam = useSearchParams().get("tour");
	const [seenParam, setSeenParam] = useState<string | null>(null);
	const [tour, setTour] = useState<{ steps: TourStep[]; index: number } | null>(null);
	const [welcomed, setWelcomed] = useState(false);

	const startTour = useCallback((experience: Experience) => {
		const steps = tourSteps(experience);
		setTour(steps.length > 0 ? { steps, index: 0 } : null);
	}, []);

	if (tourParam !== seenParam) {
		setSeenParam(tourParam);
		const requested = parseExperience(tourParam);
		if (requested) startTour(requested);
	}

	const endTour = useCallback(() => {
		setTour(null);
		if (tourParam) router.replace(pathname);
	}, [tourParam, router, pathname]);

	const needsWelcome = isLoaded && user && !welcomed && readPreferences(user.unsafeMetadata).experience === null;

	const choose = (experience: Experience) => {
		setWelcomed(true);
		startTour(experience);
		user?.update({ unsafeMetadata: { ...user.unsafeMetadata, experience } }).catch(() => {});
	};

	return (
		<>
			<Workbench p={predictor} onTour={startTour} />
			{needsWelcome && <WelcomeDialog name={user.firstName} onChoose={choose} onClose={() => setWelcomed(true)} />}
			{tour && (
				<TourCard
					steps={tour.steps}
					index={tour.index}
					onIndex={(index) => setTour({ ...tour, index })}
					onClose={endTour}
					onExample={() => predictor.addExample(EXAMPLE_PROTEIN)}
				/>
			)}
		</>
	);
}
