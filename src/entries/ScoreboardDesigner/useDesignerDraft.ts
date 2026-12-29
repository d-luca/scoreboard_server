import { useCallback, useMemo, useRef, useState } from "react";
import { draftReducer, type Draft, type DraftAction } from "../../features/scoreboardDesigner/draft";
import { emptyHistory, remember, travel, type DraftHistory } from "../../features/scoreboardDesigner/history";
import { type PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";

type Callbacks = {
	report(error: unknown): void;
	clearError(): void;
};

type DesignerDraftState = {
	draft: Draft | null;
	history: DraftHistory;
	edits: PendingEdits;
	pendingCount: number;
	getCurrent(): Draft | null;
	hasSelection(): boolean;
	hasPendingEdits(): boolean;
	install(next: Draft | null): void;
	endGesture(cancel: boolean): void;
	apply(action: DraftAction): void;
	change(action: DraftAction): void;
	beginGesture(id: string): Draft;
	navigateHistory(direction: "undo" | "redo"): void;
	clearPending(): void;
};

export function useDesignerDraft({ report, clearError }: Callbacks): DesignerDraftState {
	const [draft, setDraft] = useState<Draft | null>(null);
	const current = useRef<Draft | null>(null);
	const [history, setHistory] = useState<DraftHistory>(emptyHistory);
	const historyRef = useRef(history);
	const gesture = useRef<Draft | null>(null);
	const hasSelectionRef = useRef(false);
	const pending = useRef(new Map<string, () => void>());
	const [pendingCount, setPendingCount] = useState(0);

	const edits = useMemo<PendingEdits>(
		() => ({
			stage: (id, commit) => {
				if (commit) pending.current.set(id, commit);
				else pending.current.delete(id);
				setPendingCount(pending.current.size);
			},
			flush: () => {
				for (const commit of [...pending.current.values()]) commit();
			},
		}),
		[],
	);
	const getCurrent = useCallback(() => current.current, []);
	const hasSelection = useCallback(() => hasSelectionRef.current, []);
	const hasPendingEdits = useCallback(() => pending.current.size > 0, []);
	const install = useCallback((next: Draft | null): void => {
		hasSelectionRef.current = true;
		if (next?.key !== current.current?.key) {
			historyRef.current = emptyHistory();
			setHistory(historyRef.current);
			gesture.current = null;
		}
		current.current = next;
		setDraft(next);
	}, []);
	const endGesture = useCallback(
		(cancel: boolean): void => {
			const before = gesture.current;
			gesture.current = null;
			if (!before || !current.current) return;
			if (cancel) install(before);
			else {
				historyRef.current = remember(historyRef.current, before, current.current);
				setHistory(historyRef.current);
			}
		},
		[install],
	);
	const apply = useCallback(
		(action: DraftAction): void => {
			const currentDraft = current.current;
			if (!currentDraft) throw new Error("Classic is protected. Create a custom layout to edit.");
			const next = draftReducer(currentDraft, action);
			if (!gesture.current && action.type !== "select") {
				historyRef.current = remember(historyRef.current, currentDraft, next);
				setHistory(historyRef.current);
			}
			install(next);
			clearError();
		},
		[clearError, install],
	);
	const change = useCallback(
		(action: DraftAction): void => {
			try {
				edits.flush();
				apply(action);
			} catch (error) {
				report(error);
			}
		},
		[apply, edits, report],
	);
	const beginGesture = useCallback(
		(id: string): Draft => {
			edits.flush();
			apply({ type: "select", id });
			const currentDraft = current.current;
			if (!currentDraft) throw new Error("Classic cannot be manipulated.");
			gesture.current = currentDraft;
			return currentDraft;
		},
		[apply, edits],
	);
	const navigateHistory = useCallback(
		(direction: "undo" | "redo"): void => {
			try {
				endGesture(false);
				edits.flush();
				const currentDraft = current.current;
				if (!currentDraft) return;
				const next = travel(historyRef.current, currentDraft, direction);
				historyRef.current = next.history;
				setHistory(next.history);
				install(next.draft);
				clearError();
			} catch (error) {
				report(error);
			}
		},
		[clearError, edits, endGesture, install, report],
	);
	const clearPending = useCallback((): void => {
		pending.current.clear();
		setPendingCount(0);
	}, []);

	return {
		draft,
		history,
		edits,
		pendingCount,
		getCurrent,
		hasSelection,
		hasPendingEdits,
		install,
		endGesture,
		apply,
		change,
		beginGesture,
		navigateHistory,
		clearPending,
	};
}
