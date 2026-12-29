import type { KeyboardEvent } from "react";
import {
	findNode,
	isLocked,
	parentOf,
	type Draft,
	type DraftAction,
} from "../../features/scoreboardDesigner/draft";
import { resolveLayout } from "../../lib/layouts/resolveLayout";

type Actions = {
	busy: boolean;
	modalOpen: boolean;
	hasDraft: boolean;
	blocked: boolean;
	stale: boolean;
	getCurrent(): Draft | null;
	save(): void;
	navigateHistory(direction: "undo" | "redo"): void;
	remove(id: string): void;
	change(action: DraftAction): void;
};

export function handleDesignerKeyDown(event: KeyboardEvent<HTMLDivElement>, actions: Actions): void {
	if (event.defaultPrevented || actions.busy || actions.modalOpen) return;
	const command = event.ctrlKey || event.metaKey;
	if (command && event.key.toLowerCase() === "s") {
		event.preventDefault();
		if (actions.hasDraft && !actions.blocked && !actions.stale) actions.save();
		return;
	}
	if (
		event.target instanceof HTMLElement &&
		event.target.closest("input, textarea, select, [contenteditable]")
	)
		return;

	const currentDraft = actions.getCurrent();
	if (command && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
		event.preventDefault();
		actions.navigateHistory(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
	} else if (event.key === "Delete" && currentDraft) {
		event.preventDefault();
		const id = currentDraft.selectedId;
		if (id !== currentDraft.definition.root.id && !isLocked(currentDraft.definition, id)) actions.remove(id);
	} else if (event.key.startsWith("Arrow") && !command && !event.altKey && currentDraft) {
		const node = findNode(currentDraft.definition.root, currentDraft.selectedId);
		const parent = parentOf(currentDraft.definition.root, node.id);
		if (
			node.kind === "root" ||
			!parent ||
			isLocked(currentDraft.definition, node.id) ||
			(parent.kind === "container" && parent.mode !== "free") ||
			!resolveLayout(currentDraft.definition.root).nodes.some((item) => item.id === node.id)
		)
			return;
		event.preventDefault();
		const step = event.shiftKey ? 10 : 1;
		const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
		const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
		actions.change({
			type: "update",
			id: node.id,
			update: (node) => {
				if (node.kind !== "root") {
					node.frame.x += dx;
					node.frame.y += dy;
				}
			},
		});
	}
}
