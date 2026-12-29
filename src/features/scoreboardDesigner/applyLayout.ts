import type { LayoutLibrarySnapshot } from "../../bindings/LayoutLibrarySnapshot";
import type { SavedLayoutSelection } from "../../bindings/SavedLayoutSelection";
import { FRAME_HEIGHT, FRAME_WIDTH } from "../../lib/scoreboardGeometry";
import { hasUnappliedAppearance, isDirty, type Draft } from "./draft";

export type ApplyConfirmation = {
	selection: SavedLayoutSelection;
	sessionId: string;
	expectedPublishedRevision: number;
	expectedSavedRevision: number | null;
	layoutId: string | null;
	publishedName: string;
	publishedWidth: number;
	publishedHeight: number;
	targetName: string;
	targetWidth: number;
	targetHeight: number;
};

export type ApplyPlan =
	| { kind: "unchanged" }
	| { kind: "confirm"; confirmation: ApplyConfirmation }
	| { kind: "publish"; confirmation: ApplyConfirmation };

export function planApply(draft: Draft | null, library: LayoutLibrarySnapshot): ApplyPlan {
	if (draft && isDirty(draft)) {
		throw new Error("Save or discard the current draft before applying it.");
	}

	const saved = draft?.saved ?? null;
	const latestSaved = saved ? library.entries.find((entry) => entry.id === saved.id) : null;
	if (saved && (!latestSaved || latestSaved.revision !== saved.revision)) {
		throw new Error("The saved layout is stale or was removed. Reload it before applying.");
	}

	const selection: SavedLayoutSelection = latestSaved
		? { kind: "custom", id: latestSaved.id, expectedRevision: latestSaved.revision }
		: { kind: "classic" };
	const publication = library.published;
	if (
		selection.kind === "classic"
			? publication.selection.kind === "classic"
			: publication.selection.kind === "custom" &&
				publication.selection.sourceId === latestSaved?.id &&
				publication.selection.sourceRevision === latestSaved?.revision &&
				publication.selection.sourceName === latestSaved?.name &&
				JSON.stringify(publication.selection.root) === JSON.stringify(latestSaved?.definition.root)
	) {
		return { kind: "unchanged" };
	}

	const target = latestSaved;
	const confirmation: ApplyConfirmation = {
		selection,
		sessionId: library.sessionId,
		expectedPublishedRevision: publication.revision,
		expectedSavedRevision: target?.revision ?? null,
		layoutId: target?.id ?? null,
		publishedName: publication.selection.kind === "custom" ? publication.selection.sourceName : "Classic",
		publishedWidth: publication.selection.kind === "custom" ? publication.selection.root.width : FRAME_WIDTH,
		publishedHeight:
			publication.selection.kind === "custom" ? publication.selection.root.height : FRAME_HEIGHT,
		targetName: target?.name ?? "Classic",
		targetWidth: target?.definition.root.width ?? FRAME_WIDTH,
		targetHeight: target?.definition.root.height ?? FRAME_HEIGHT,
	};
	const changesAppearance = target
		? hasUnappliedAppearance(target, publication.selection)
		: publication.selection.kind !== "classic";
	return changesAppearance ? { kind: "confirm", confirmation } : { kind: "publish", confirmation };
}

export function applyConfirmationStaleMessage(
	confirmation: ApplyConfirmation,
	library: LayoutLibrarySnapshot | null,
): string | null {
	if (
		!library ||
		library.sessionId !== confirmation.sessionId ||
		library.published.sessionId !== confirmation.sessionId ||
		library.published.revision !== confirmation.expectedPublishedRevision
	) {
		return "The published layout changed while you were confirming. Review the current selection and apply again.";
	}

	const saved = confirmation.layoutId
		? library.entries.find((entry) => entry.id === confirmation.layoutId)
		: null;
	if (confirmation.layoutId && (!saved || saved.revision !== confirmation.expectedSavedRevision)) {
		return "The saved layout changed while you were confirming. Reload it, then review and apply again.";
	}

	return null;
}
