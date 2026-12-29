import { useCallback, useRef, useState } from "react";
import {
	type ApplyConfirmation,
	applyConfirmationStaleMessage,
} from "../../features/scoreboardDesigner/applyLayout";
import {
	duplicateDraft,
	openDraft,
	validateDraft,
	type Draft,
} from "../../features/scoreboardDesigner/draft";
import type { PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";
import type { LayoutLibrarySnapshot } from "../../bindings/LayoutLibrarySnapshot";
import type { SavedLayout } from "../../bindings/SavedLayout";
import { useLayoutsStore } from "../../lib/stores/layoutsStore";

type Options = {
	getCurrent(): Draft | null;
	install(draft: Draft | null): void;
	endGesture(cancel: boolean): void;
	edits: PendingEdits;
	report(error: unknown): void;
	clearError(): void;
	onApplyStale(message: string): void;
	onApplyComplete(): void;
};

type LayoutCommands = {
	busy: boolean;
	isInFlight(): boolean;
	run(operation: () => Promise<void>): Promise<void>;
	save(): Promise<boolean>;
	publish(confirmation: ApplyConfirmation, revalidate: boolean): Promise<void>;
	openLayout(id: string): void;
	duplicateCurrent(): void;
	refreshLibrary(): Promise<void>;
	renameLayout(saved: SavedLayout, name: string): Promise<SavedLayout>;
	removeLayout(saved: SavedLayout): Promise<void>;
	recoverStorage(token: string): Promise<void>;
	getLibrary(): LayoutLibrarySnapshot | null;
	getRecoveryToken(): string | null;
};

function isRevisionConflict(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "revision-conflict";
}

const revisionConflictMessage =
	"A layout revision changed before Apply completed. Reload the library, then review and confirm Apply again.";

export function useLayoutCommands({
	getCurrent,
	install,
	endGesture,
	edits,
	report,
	clearError,
	onApplyStale,
	onApplyComplete,
}: Options): LayoutCommands {
	const [busy, setBusy] = useState(false);
	const inFlight = useRef(false);
	const isInFlight = useCallback(() => inFlight.current, []);

	const run = useCallback(
		async (operation: () => Promise<void>): Promise<void> => {
			if (inFlight.current) return;
			inFlight.current = true;
			setBusy(true);
			try {
				await operation();
				clearError();
			} catch (error) {
				report(error);
			} finally {
				inFlight.current = false;
				setBusy(false);
			}
		},
		[clearError, report],
	);

	const save = useCallback(async (): Promise<boolean> => {
		if (inFlight.current) return false;
		endGesture(false);
		inFlight.current = true;
		setBusy(true);
		try {
			edits.flush();
			const draft = getCurrent();
			if (!draft) throw new Error("Classic cannot be saved as a custom definition.");
			validateDraft(draft.definition);
			const store = useLayoutsStore.getState();
			const saved = draft.saved
				? await store.save(draft.saved, draft.name, draft.definition)
				: await store.create(draft.name, draft.definition);
			install({ ...draft, name: saved.name, definition: structuredClone(saved.definition), saved });
			clearError();
			return true;
		} catch (error) {
			report(error);
			return false;
		} finally {
			inFlight.current = false;
			setBusy(false);
		}
	}, [clearError, edits, endGesture, getCurrent, install, report]);

	const publish = useCallback(
		async (confirmation: ApplyConfirmation, revalidate: boolean): Promise<void> => {
			if (inFlight.current) return;
			inFlight.current = true;
			setBusy(true);
			try {
				const store = useLayoutsStore.getState();
				if (revalidate) {
					await store.refresh();
					const latest = useLayoutsStore.getState().library;
					const staleMessage = applyConfirmationStaleMessage(confirmation, latest);
					if (staleMessage) {
						onApplyStale(staleMessage);
						return;
					}
				}
				await useLayoutsStore
					.getState()
					.apply(confirmation.selection, confirmation.expectedPublishedRevision);
				onApplyComplete();
			} catch (error) {
				report(error);
				if (isRevisionConflict(error)) onApplyStale(revisionConflictMessage);
			} finally {
				inFlight.current = false;
				setBusy(false);
			}
		},
		[onApplyComplete, onApplyStale, report],
	);

	const openLayout = useCallback(
		(id: string): void => {
			if (id === "classic") {
				install(null);
				return;
			}
			const saved = useLayoutsStore.getState().library?.entries.find((entry) => entry.id === id);
			if (!saved) throw new Error("This layout was removed. Reload the library.");
			install(openDraft(saved));
		},
		[install],
	);

	const duplicateCurrent = useCallback((): void => {
		const saved = getCurrent()?.saved;
		if (!saved) throw new Error("Save this layout before duplicating it.");
		const source = useLayoutsStore.getState().library?.entries.find((entry) => entry.id === saved.id);
		if (!source || source.revision !== saved.revision)
			throw new Error("The saved layout changed. Reload it before duplicating.");
		install(duplicateDraft(source));
	}, [getCurrent, install]);

	const refreshLibrary = useCallback((): Promise<void> => useLayoutsStore.getState().refresh(), []);
	const renameLayout = useCallback(
		(saved: SavedLayout, name: string): Promise<SavedLayout> =>
			useLayoutsStore.getState().rename(saved, name),
		[],
	);
	const removeLayout = useCallback(
		(saved: SavedLayout): Promise<void> => useLayoutsStore.getState().remove(saved),
		[],
	);
	const recoverStorage = useCallback(
		(token: string): Promise<void> => useLayoutsStore.getState().recover(token),
		[],
	);
	const getLibrary = useCallback(() => useLayoutsStore.getState().library, []);
	const getRecoveryToken = useCallback(
		() => useLayoutsStore.getState().library?.storageStatus.recoveryToken ?? null,
		[],
	);

	return {
		busy,
		isInFlight,
		run,
		save,
		publish,
		openLayout,
		duplicateCurrent,
		refreshLibrary,
		renameLayout,
		removeLayout,
		recoverStorage,
		getLibrary,
		getRecoveryToken,
	};
}
