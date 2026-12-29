import type { Dispatch, JSX, SetStateAction } from "react";
import { Button } from "../../components/ui/Button/Button";
import { Choice, CommitField, NumberField } from "../../features/scoreboardDesigner/Fields";
import { hasUnappliedAppearance, type Draft } from "../../features/scoreboardDesigner/draft";
import { PendingEditsContext, type PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";
import type { LayoutLibrarySnapshot } from "../../bindings/LayoutLibrarySnapshot";
import type { SavedLayout } from "../../bindings/SavedLayout";
import type { LayoutRenderInputs } from "../../lib/layouts/bindings";
import type { PreviewMode } from "./usePreviewData";

type Props = {
	draft: Draft | null;
	dirty: boolean;
	saved: SavedLayout | null | undefined;
	published: LayoutLibrarySnapshot["published"]["selection"] | undefined;
	mode: PreviewMode;
	liveError: string | null;
	showSamples: boolean;
	samples: LayoutRenderInputs;
	sampleEdits: PendingEdits;
	setMode(mode: PreviewMode): void;
	toggleSamples(): void;
	setSamples: Dispatch<SetStateAction<LayoutRenderInputs>>;
};

export function DesignerPreviewFooter({
	draft,
	dirty,
	saved,
	published,
	mode,
	liveError,
	showSamples,
	samples,
	sampleEdits,
	setMode,
	toggleSamples,
	setSamples,
}: Props): JSX.Element {
	return (
		<footer className="designer-footer">
			<div className="designer-preview-toolbar">
				<Choice label="Preview data" choices={["Sample", "Live"] as const} value={mode} onChange={setMode} />
				{mode === "Sample" && (
					<Button
						type="button"
						size="sm"
						aria-expanded={showSamples}
						aria-controls="designer-samples"
						onClick={toggleSamples}
					>
						{showSamples ? "Hide" : "Edit"} sample data
					</Button>
				)}
				<span className="designer-preview-status">
					{mode === "Live"
						? `Read-only match values${liveError ? ` · ${liveError}` : ""}`
						: "Preview only · match unchanged"}
				</span>
				<div className="designer-preview-meta">
					<div className="designer-layout-status">
						<span>
							{draft
								? dirty
									? "Modified / unsaved"
									: `Saved · revision ${saved?.revision}`
								: "Classic · protected"}
						</span>
						{saved && published && hasUnappliedAppearance(saved, published) && (
							<span>Saved appearance not applied</span>
						)}
						{draft && saved && draft.name !== saved.name && <span>Draft name: {draft.name}</span>}
					</div>
					<details className="designer-preview-help">
						<summary>Help &amp; shortcuts</summary>
						<div>
							<p>
								Preview only. Save never publishes or changes the match. Apply publishes the selected saved
								layout without changing match state.
							</p>
							<p>
								Drag/resize Free children; drag Row/Column children to reorder. Space or middle-drag pans.
								Ctrl+S saves; Ctrl+Z / Ctrl+Shift+Z undo/redo. Arrows nudge 1px; Shift+arrows 10px.
							</p>
						</div>
					</details>
				</div>
			</div>
			{mode === "Sample" && showSamples && (
				<PendingEditsContext.Provider value={sampleEdits}>
					<div id="designer-samples" className="designer-samples">
						{(
							[
								["homeName", "Home name"],
								["homeScore", "Home score"],
								["homeColor", "Home color"],
								["awayName", "Away name"],
								["awayScore", "Away score"],
								["awayColor", "Away color"],
								["timerSeconds", "Timer (seconds)"],
								["periodPrefix", "Period prefix"],
								["periodNumber", "Period number"],
							] as const
						).map(([key, label]) => {
							const value = samples[key];
							return typeof value === "number" ? (
								<NumberField
									key={key}
									id={`sample-${key}`}
									label={label}
									value={value}
									edits={sampleEdits}
									min={key === "periodNumber" ? 1 : 0}
									max={999999}
									integer
									onCommit={(value) => setSamples((current) => ({ ...current, [key]: value }))}
								/>
							) : (
								<CommitField
									key={key}
									id={`sample-${key}`}
									label={label}
									value={value}
									edits={sampleEdits}
									colorPicker={key === "homeColor" || key === "awayColor"}
									onCommit={(value) => {
										if ((key === "homeColor" || key === "awayColor") && !/^#[0-9a-f]{6}$/i.test(value))
											throw new Error("Use #RRGGBB.");
										setSamples((current) => ({ ...current, [key]: value }));
									}}
								/>
							);
						})}
					</div>
				</PendingEditsContext.Provider>
			)}
		</footer>
	);
}
