"use client";

import { useSession, useUser } from "@clerk/nextjs";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { CourseDialog, TourCard, WelcomeDialog } from "./tour";
import { usePredictor } from "./use-predictor";
import { Workbench } from "./workbench";
import { Experience, readPreferences } from "@/utils/preferences";
import { Course, EXAMPLE_PROTEIN, TourStep, parseCourse, tourSteps } from "@/utils/tour";

export function App() {
	const predictor = usePredictor();
	const { isLoaded, user } = useUser();
	const { session } = useSession();
	const router = useRouter();
	const pathname = usePathname();
	const tourParam = useSearchParams().get("tour");
	const [seenParam, setSeenParam] = useState<string | null>(null);
	const [tour, setTour] = useState<{ steps: TourStep[]; index: number } | null>(null);
	const [welcomed, setWelcomed] = useState(false);
	const [choosingCourse, setChoosingCourse] = useState(false);

	const startTour = useCallback((course: Course) => {
		setChoosingCourse(false);
		setTour({ steps: tourSteps(course), index: 0 });
	}, []);

	if (tourParam !== seenParam) {
		setSeenParam(tourParam);
		const requested = parseCourse(tourParam);
		if (requested) startTour(requested);
	}

	const endTour = useCallback(() => {
		setTour(null);
		if (tourParam) router.replace(pathname);
	}, [tourParam, router, pathname]);

	const needsWelcome =
		isLoaded && user && session?.status === "active" && !welcomed && readPreferences(user.unsafeMetadata).experience === null;

	const choose = (experience: Experience, course: Course | null) => {
		setWelcomed(true);
		if (course) startTour(course);
		user?.updateMetadata({ unsafeMetadata: { experience } }).catch(() => {});
	};

	return (
		<>
			<Workbench p={predictor} onAppTour={() => startTour("app")} onLearn={() => setChoosingCourse(true)} />
			{needsWelcome && <WelcomeDialog name={user.firstName} onChoose={choose} onClose={() => setWelcomed(true)} />}
			{choosingCourse && <CourseDialog onChoose={startTour} onClose={() => setChoosingCourse(false)} />}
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
