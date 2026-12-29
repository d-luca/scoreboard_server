import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { Button } from "../../components/ui/Button/Button";
import type { DesignerCloseRequest } from "../../bindings/DesignerCloseRequest";
import type { DesignerCloseDecision } from "../../bindings/DesignerCloseDecision";
import { layoutErrorMessage, useLayoutsStore } from "../../lib/stores/layoutsStore";
import { useScoreboardStore } from "../../lib/stores/desktopScoreboardStore";
import { PendingEditsContext } from "../../features/scoreboardDesigner/pendingEdits";
import {
	duplicateDraft,
	findNode,
	isDirty,
	newDraft,
	openDraft,
	isLocked,
	parentOf,
} from "../../features/scoreboardDesigner/draft";
import { planApply } from "../../features/scoreboardDesigner/applyLayout";
import { connectDesignerLifecycle, designerLifecycle } from "../../features/scoreboardDesigner/lifecycle";
import { resolveLayout } from "../../lib/layouts/resolveLayout";
import { DesignerDialogs, type Modal } from "./DesignerDialogs";
import { DesignerHeader } from "./DesignerHeader";
import { DesignerPreviewFooter } from "./DesignerPreviewFooter";
import { DesignerWorkspace } from "./DesignerWorkspace";
import { useDesignerDraft } from "./useDesignerDraft";
import { useLayoutCommands } from "./useLayoutCommands";
import { usePreviewData } from "./usePreviewData";
import "./designer.css";

export function ScoreboardDesignerWindow(): JSX.Element {
	const library = useLayoutsStore((store) => store.library);
	const storeError = useLayoutsStore((store) => store.error);
	const live = useScoreboardStore((store) => store.state);
	const liveError = useScoreboardStore((store) => store.error);
	const [error, setError] = useState<string | null>(null);
	const [closing, setClosing] = useState(false);
	const nativeResolving = useRef(false);
	const closeRequest = useRef<DesignerCloseRequest | null>(null);
	const [guardReady, setGuardReady] = useState(false);
	const [guardEpoch, setGuardEpoch] = useState(0);
	const [modal, setModal] = useState<Modal | null>(null);
	const report = useCallback((error: unknown): void => setError(layoutErrorMessage(error)), []);
	const clearError = useCallback((): void => setError(null), []);
	const {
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
	} = useDesignerDraft({ report, clearError });
	const onApplyStale = useCallback((message: string): void => {
		setModal(null);
		setError(message);
	}, []);
	const onApplyComplete = useCallback((): void => {
		setModal(null);
		clearError();
	}, [clearError]);
	const {
		busy: operationBusy,
		isInFlight,
		run,
		save,
		publish,
	} = useLayoutCommands({
		getCurrent,
		install,
		endGesture,
		edits,
		report,
		clearError,
		onApplyStale,
		onApplyComplete,
	});
	const busy = operationBusy || closing;
	const { inputs, samples, setSamples, mode, setMode, showSamples, toggleSamples, sampleEdits } =
		usePreviewData(live);

	const attempt = (action: () => void): void => {
		try {
			action();
		} catch (error) {
			report(error);
		}
	};
	const request = (proceed: () => void): void => {
		if (isInFlight() || modal) return;
		endGesture(false);
		const currentDraft = getCurrent();
		if ((currentDraft && isDirty(currentDraft)) || hasPendingEdits()) setModal({ kind: "guard", proceed });
		else proceed();
	};
	const discard = (proceed: () => void): void => {
		clearPending();
		setError(null);
		setModal(null);
		const currentDraft = getCurrent();
		install(currentDraft?.saved ? openDraft(currentDraft.saved) : null);
		proceed();
	};
	const selectLayout = (id: string): void => {
		if (id === "classic") {
			install(null);
			return;
		}
		const saved = useLayoutsStore.getState().library?.entries.find((entry) => entry.id === id);
		if (!saved) throw new Error("This layout was removed. Reload the library.");
		install(openDraft(saved));
	};
	const duplicate = (): void => {
		const saved = getCurrent()?.saved;
		if (!saved) throw new Error("Save this layout before duplicating it.");
		const source = useLayoutsStore.getState().library?.entries.find((entry) => entry.id === saved.id);
		if (!source || source.revision !== saved.revision)
			throw new Error("The saved layout changed. Reload it before duplicating.");
		install(duplicateDraft(source));
	};
	const deleteLayout = (): void => {
		const saved = getCurrent()?.saved;
		if (!saved) throw new Error("Only saved custom layouts can be deleted.");
		setModal({
			kind: "confirm",
			title: "Delete saved layout?",
			message: `Delete "${saved.name}" from the library? This cannot be undone.`,
			proceed: () => {
				void run(async () => {
					await useLayoutsStore.getState().remove(saved);
					setModal(null);
					install(null);
				});
			},
		});
	};
	const startApply = (): void => {
		if (isInFlight()) return;
		const library = useLayoutsStore.getState().library;
		if (!library) {
			report(new Error("Load the layout library before applying."));
			return;
		}
		if (library.storageStatus.state === "blocked") {
			report(new Error(library.storageStatus.message ?? "Layout storage is blocked."));
			return;
		}
		const draft = getCurrent();
		if (hasPendingEdits()) {
			report(new Error("Save or discard the current draft before applying it."));
			return;
		}
		try {
			const plan = planApply(draft, library);
			if (plan.kind === "unchanged") {
				clearError();
				return;
			}
			if (plan.kind === "confirm") {
				setModal({ kind: "apply", confirmation: plan.confirmation });
				return;
			}
			void publish(plan.confirmation, false);
		} catch (error) {
			report(error);
		}
	};
	const remove = (id: string): void =>
		attempt(() => {
			edits.flush();
			const draft = getCurrent();
			if (!draft) return;
			const node = findNode(draft.definition.root, id);
			if ("children" in node && node.children.length > 0) {
				setModal({
					kind: "confirm",
					title: "Remove subtree?",
					message: "Remove this container and all its children? This can be undone.",
					proceed: () => {
						change({ type: "remove", id });
						setModal(null);
					},
				});
			} else apply({ type: "remove", id });
		});

	useEffect(() => {
		const unsubscribe = useLayoutsStore.subscribe(({ library }) => {
			if (hasSelection() || !library) return;
			const published = library.published.selection;
			const source =
				published.kind === "custom"
					? library.entries.find((entry) => entry.id === published.sourceId)
					: undefined;
			install(source ? openDraft(source) : null);
		});
		void useLayoutsStore.getState().refresh().catch(report);
		void useScoreboardStore.getState().connect();
		return unsubscribe;
	}, [hasSelection, install, report]);

	const resolveClose = useCallback(
		async (request: DesignerCloseRequest, decision: DesignerCloseDecision): Promise<void> => {
			if (nativeResolving.current) return;
			nativeResolving.current = true;
			setClosing(true);
			try {
				await designerLifecycle.resolve(request.requestId, decision);
				if (closeRequest.current?.requestId === request.requestId) {
					closeRequest.current = null;
					setModal((modal) => (modal?.kind === "close" ? null : modal));
				}
			} catch (error) {
				report(error);
			} finally {
				nativeResolving.current = false;
				setClosing(false);
			}
		},
		[report],
	);
	const receiveClose = useCallback(
		(request: DesignerCloseRequest): void => {
			endGesture(false);
			const previous = closeRequest.current;
			closeRequest.current = request;
			if (nativeResolving.current && previous?.requestId === request.requestId) {
				setModal((modal) => (modal?.kind === "close" ? { kind: "close", request } : modal));
			} else {
				const currentDraft = getCurrent();
				if (isInFlight() || (currentDraft && isDirty(currentDraft)) || hasPendingEdits()) {
					setModal({ kind: "close", request });
				} else {
					void resolveClose(request, "allow");
				}
			}
		},
		[endGesture, getCurrent, hasPendingEdits, isInFlight, resolveClose],
	);
	useEffect(() => {
		let active = true;
		let stop: (() => void) | null = null;
		void connectDesignerLifecycle(
			designerLifecycle,
			(request) => {
				if (active) receiveClose(request);
			},
			(failure) => {
				if (!active) return;
				if (closeRequest.current?.requestId === failure.requestId) {
					closeRequest.current = null;
					setModal((modal) => (modal?.kind === "close" ? null : modal));
				}
				report(new Error(failure.message));
			},
		).then(
			(unlisten) => {
				if (active) {
					stop = unlisten;
					setGuardReady(true);
				} else unlisten();
			},
			(error: unknown) => {
				if (active) report(error);
			},
		);
		return () => {
			active = false;
			stop?.();
		};
	}, [guardEpoch, receiveClose, report]);
	const promptId = modal?.kind === "close" ? modal.request.requestId : null;
	useEffect(() => {
		if (promptId) void designerLifecycle.promptOpened(promptId).catch(report);
	}, [promptId, report]);
	const cancelModal = (): void => {
		if (modal?.kind === "close") void resolveClose(modal.request, "cancel");
		else setModal(null);
	};
	const saved = draft?.saved;
	const published = library?.published.selection;
	const dirty = draft !== null && (isDirty(draft) || pendingCount > 0);
	const stale =
		saved && library && library.entries.find((entry) => entry.id === saved.id)?.revision !== saved.revision;
	const protectedSource = saved && published?.kind === "custom" && published.sourceId === saved.id;
	const blocked = library?.storageStatus.state === "blocked";
	const ribbonDisabledReason = busy
		? "Wait for the current operation to finish."
		: modal
			? "Finish or cancel the open dialog first."
			: !library
				? "Load the layout library first."
				: undefined;
	const applyDisabledReason =
		ribbonDisabledReason ??
		(blocked
			? "Resolve the layout storage error before applying."
			: stale
				? "The saved layout changed or was deleted. Reload the library before applying."
				: dirty || pendingCount > 0
					? "Save or discard your unsaved changes before applying."
					: undefined);
	return (
		<PendingEditsContext.Provider value={edits}>
			<div
				className="designer-window"
				onKeyDown={(event) => {
					if (event.defaultPrevented || busy || modal) return;
					const command = event.ctrlKey || event.metaKey;
					if (command && event.key.toLowerCase() === "s") {
						event.preventDefault();
						if (draft && !blocked && !stale) void save();
						return;
					}
					if (
						event.target instanceof HTMLElement &&
						event.target.closest("input, textarea, select, [contenteditable]")
					)
						return;
					const currentDraft = getCurrent();
					if (command && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
						event.preventDefault();
						navigateHistory(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
					} else if (event.key === "Delete" && currentDraft) {
						event.preventDefault();
						const id = currentDraft.selectedId;
						if (id !== currentDraft.definition.root.id && !isLocked(currentDraft.definition, id)) remove(id);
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
						change({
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
				}}
			>
				<DesignerHeader
					library={library}
					draft={draft}
					saved={saved}
					published={published}
					history={history}
					edits={edits}
					pendingCount={pendingCount}
					dirty={dirty}
					busy={busy}
					modalOpen={Boolean(modal)}
					blocked={blocked}
					stale={Boolean(stale)}
					protectedSource={Boolean(protectedSource)}
					applyDisabledReason={applyDisabledReason}
					ribbonDisabled={Boolean(ribbonDisabledReason)}
					onSelectLayout={(id) => request(() => attempt(() => selectLayout(id)))}
					onDraftNameCommit={(name) => apply({ type: "name", name })}
					onNewBlank={() => request(() => install(newDraft("blank")))}
					onNewStarter={() => request(() => install(newDraft("starter")))}
					onUndo={() => navigateHistory("undo")}
					onRedo={() => navigateHistory("redo")}
					onSave={() => void save()}
					onApply={startApply}
					onRename={() =>
						request(() => {
							const saved = getCurrent()?.saved;
							if (saved) setModal({ kind: "rename", saved });
						})
					}
					onDuplicate={() => request(() => attempt(duplicate))}
					onDelete={() => request(() => attempt(deleteLayout))}
					onReload={() =>
						request(() => {
							void run(async () => {
								await useLayoutsStore.getState().refresh();
								selectLayout(getCurrent()?.saved?.id ?? "classic");
							});
						})
					}
				/>
				{!guardReady && (
					<div className="designer-alert" role="status">
						Initializing native close guard. Closing is blocked until the designer can respond.
						<Button type="button" size="sm" onClick={() => setGuardEpoch((value) => value + 1)}>
							Retry close guard
						</Button>
					</div>
				)}
				{(error || storeError) && (
					<div role="alert" className="designer-alert">
						{error ?? storeError}
					</div>
				)}
				{stale && (
					<div role="alert" className="designer-alert">
						This saved layout changed or was deleted elsewhere. Your draft is preserved. Reload explicitly
						before saving.
					</div>
				)}
				{blocked && (
					<div role="alert" className="designer-alert">
						{library.storageStatus.message} The original file is preserved; Save is blocked.
						{library.storageStatus.recoveryToken && (
							<Button
								type="button"
								variant="destructive"
								size="sm"
								disabled={busy}
								onClick={() =>
									request(() => {
										const token = useLayoutsStore.getState().library?.storageStatus.recoveryToken;
										if (!token) {
											report(new Error("Reload storage status before recovery."));
											return;
										}
										setModal({
											kind: "confirm",
											title: "Back up and reset layout storage?",
											message:
												"Preserve the original in a backup and reset the library and published selection to Classic.",
											proceed: () => {
												void run(async () => {
													await useLayoutsStore.getState().recover(token);
													install(null);
													setModal(null);
												});
											},
										});
									})
								}
							>
								Back up and reset
							</Button>
						)}
					</div>
				)}
				{!library ? (
					<div className="designer-loading">
						Loading layout library...{" "}
						<Button
							type="button"
							onClick={() => {
								void useLayoutsStore.getState().refresh().catch(report);
							}}
						>
							Retry
						</Button>
					</div>
				) : (
					<DesignerWorkspace
						draft={draft}
						inputs={inputs}
						disabled={busy || Boolean(modal)}
						edits={edits}
						change={apply}
						remove={remove}
						editing={{
							begin: beginGesture,
							change: apply,
							end: endGesture,
							error: report,
						}}
					/>
				)}
				<DesignerPreviewFooter
					draft={draft}
					dirty={dirty}
					saved={saved}
					published={published}
					mode={mode}
					liveError={liveError}
					showSamples={showSamples}
					samples={samples}
					sampleEdits={sampleEdits}
					setMode={setMode}
					toggleSamples={toggleSamples}
					setSamples={setSamples}
				/>
				{modal && (
					<DesignerDialogs
						modal={modal}
						busy={busy}
						blocked={blocked}
						error={error}
						onSaveChanges={() => {
							const currentDraft = getCurrent();
							if (modal.kind === "close" && (!currentDraft || !isDirty(currentDraft)) && !hasPendingEdits()) {
								void resolveClose(modal.request, "allow");
								return;
							}
							if (modal.kind !== "close" && modal.kind !== "guard") return;
							void save().then((ok) => {
								if (ok) {
									if (modal.kind === "close") void resolveClose(modal.request, "allow");
									else if (modal.kind === "guard") {
										setModal(null);
										modal.proceed();
									}
								}
							});
						}}
						onDiscard={() => {
							if (modal.kind === "close") void resolveClose(modal.request, "allow");
							else if (modal.kind === "guard") discard(modal.proceed);
						}}
						onCancel={cancelModal}
						onRename={(saved, name) => {
							void run(async () => {
								const renamed = await useLayoutsStore.getState().rename(saved, name);
								install(openDraft(renamed));
								setModal(null);
							});
						}}
						onApply={(confirmation) => void publish(confirmation, true)}
						onConfirm={() => {
							if (modal.kind === "confirm") modal.proceed();
						}}
					/>
				)}
			</div>
		</PendingEditsContext.Provider>
	);
}
