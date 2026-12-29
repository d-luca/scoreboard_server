import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type { LayoutRenderInputs } from "../../lib/layouts/bindings";
import { inputsFromLiveState } from "../../lib/layouts/bindings";
import { type PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";

export type PreviewMode = "Sample" | "Live";

const initialSamples: LayoutRenderInputs = {
	timerSeconds: 900,
	periodPrefix: "PERIODO",
	periodNumber: 1,
	homeName: "HOME",
	awayName: "AWAY",
	homeScore: 0,
	awayScore: 0,
	homeColor: "#00FF00",
	awayColor: "#FF0000",
};

export function usePreviewData(live: Parameters<typeof inputsFromLiveState>[0]): {
	inputs: LayoutRenderInputs;
	samples: LayoutRenderInputs;
	setSamples: Dispatch<SetStateAction<LayoutRenderInputs>>;
	mode: PreviewMode;
	setMode(mode: PreviewMode): void;
	showSamples: boolean;
	toggleSamples(): void;
	sampleEdits: PendingEdits;
} {
	const [samples, setSamples] = useState(initialSamples);
	const [mode, setMode] = useState<PreviewMode>("Sample");
	const [showSamples, setShowSamples] = useState(false);
	const inputs = useMemo(
		() =>
			mode === "Live"
				? inputsFromLiveState(live)
				: {
						...samples,
						homeLogoId: live.teamHomeLogoId,
						awayLogoId: live.teamAwayLogoId,
					},
		[mode, live, samples],
	);
	const sampleEdits = useMemo<PendingEdits>(() => ({ stage: () => undefined, flush: () => undefined }), []);

	return {
		inputs,
		samples,
		setSamples,
		mode,
		setMode,
		showSamples,
		toggleSamples: () => setShowSamples((value) => !value),
		sampleEdits,
	};
}
