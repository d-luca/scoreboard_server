import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { DesignerCloseDecision } from "../../bindings/DesignerCloseDecision";
import type { DesignerCloseError } from "../../bindings/DesignerCloseError";
import type { DesignerCloseRequest } from "../../bindings/DesignerCloseRequest";
import { isDirty, type Draft } from "../../features/scoreboardDesigner/draft";
import { connectDesignerLifecycle, designerLifecycle } from "../../features/scoreboardDesigner/lifecycle";
import type { Modal } from "./DesignerDialogs";

type Options = {
	modal: Modal | null;
	setModal: Dispatch<SetStateAction<Modal | null>>;
	getCurrent(): Draft | null;
	hasPendingEdits(): boolean;
	isInFlight(): boolean;
	endGesture(cancel: boolean): void;
	report(error: unknown): void;
};

type DesignerCloseGuard = {
	closing: boolean;
	guardReady: boolean;
	retry(): void;
	resolveClose(request: DesignerCloseRequest, decision: DesignerCloseDecision): Promise<void>;
};

export function useDesignerCloseGuard({
	modal,
	setModal,
	getCurrent,
	hasPendingEdits,
	isInFlight,
	endGesture,
	report,
}: Options): DesignerCloseGuard {
	const [closing, setClosing] = useState(false);
	const [guardReady, setGuardReady] = useState(false);
	const [guardEpoch, setGuardEpoch] = useState(0);
	const nativeResolving = useRef(false);
	const closeRequest = useRef<DesignerCloseRequest | null>(null);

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
		[report, setModal],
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
		[endGesture, getCurrent, hasPendingEdits, isInFlight, resolveClose, setModal],
	);

	useEffect(() => {
		let active = true;
		let stop: (() => void) | null = null;
		void connectDesignerLifecycle(
			designerLifecycle,
			(request) => {
				if (active) receiveClose(request);
			},
			(failure: DesignerCloseError) => {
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
	}, [guardEpoch, receiveClose, report, setModal]);

	const promptId = modal?.kind === "close" ? modal.request.requestId : null;
	useEffect(() => {
		if (promptId) void designerLifecycle.promptOpened(promptId).catch(report);
	}, [promptId, report]);

	return {
		closing,
		guardReady,
		retry: () => setGuardEpoch((epoch) => epoch + 1),
		resolveClose,
	};
}
