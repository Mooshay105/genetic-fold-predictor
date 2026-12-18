"use client";

import { useSession, useUser } from "@clerk/nextjs";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { CourseDialog, TourCard, WelcomeDialog } from "./tour";
import { usePredictor } from "./use-predictor";
import { Workbench } from "./workbench";
import { Experience, readPreferences } from "@/utils/preferences";
import { Course, EXAMPLE_PROTEIN, TourStep, parseCourse, tourSteps } from "@/utils/tour";

export function App({ designEnabled, submissionsEnabled }: { designEnabled: boolean; submissionsEnabled: boolean }) {
	const predictor = usePredictor();
	const { isLoaded, user } = useUser();
	const { session } = useSession();
	const router = useRouter();
	const pathname = usePathname();
	const tourParam = useSearchParams().get("tour");
	const [seenParam, setSeenParam] = useState<string | null>(null);
	const [tour, setTour] = useState<{ steps: TourStep[]; index: number; fromParam: boolean } | null>(null);
	const [welcomed, setWelcomed] = useState<string>();
	const [choosingCourse, setChoosingCourse] = useState(false);

	const startTour = useCallback((course: Course, fromParam = false) => {
		setChoosingCourse(false);
		setTour({ steps: tourSteps(course), index: 0, fromParam });
	}, []);

	if (tourParam !== seenParam) {
		setSeenParam(tourParam);
		const requested = parseCourse(tourParam);
		if (requested) startTour(requested, true);
		else if (parseCourse(seenParam) && tour?.fromParam) setTour(null);
	}

	const endTour = useCallback(() => {
		setTour(null);
		if (tourParam) {
			const url = new URL(window.location.href);
			url.searchParams.delete("tour");
			router.replace(pathname + url.search + url.hash, { scroll: false });
		}
	}, [tourParam, router, pathname]);

	const needsWelcome =
		isLoaded && user && session?.status === "active" && !tour && !choosingCourse && welcomed !== user.id && readPreferences(user.unsafeMetadata).experience === null;

	const choose = (experience: Experience, course: Course | null) => {
		setWelcomed(user?.id);
		if (course) startTour(course);
		user?.updateMetadata({ unsafeMetadata: { experience } }).catch(() => {});
	};

	return (
		<>
			<Workbench submissionsEnabled={submissionsEnabled} p={predictor} designEnabled={designEnabled} onAppTour={() => startTour("app")} onLearn={() => setChoosingCourse(true)} />
			{needsWelcome && <WelcomeDialog name={user.firstName} onChoose={choose} onClose={() => setWelcomed(user?.id)} />}
			{choosingCourse && <CourseDialog onChoose={(course) => startTour(course)} onClose={() => setChoosingCourse(false)} />}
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
