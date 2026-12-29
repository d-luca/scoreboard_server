import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { Button } from "../../components/ui/Button/Button";
import { Input } from "../../components/ui/Input/Input";
import type { SavedLayout } from "../../bindings/SavedLayout";
import type { SavedLayoutSelection } from "../../bindings/SavedLayoutSelection";
import type { DesignerCloseRequest } from "../../bindings/DesignerCloseRequest";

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

export type Modal =
	| { kind: "guard"; proceed(): void }
	| { kind: "close"; request: DesignerCloseRequest }
	| { kind: "rename"; saved: SavedLayout }
	| { kind: "apply"; confirmation: ApplyConfirmation }
	| { kind: "confirm"; title: string; message: string; proceed(): void };

type Props = {
	modal: Modal;
	busy: boolean;
	blocked: boolean;
	error: string | null;
	onSaveChanges(): void;
	onDiscard(): void;
	onCancel(): void;
	onRename(saved: SavedLayout, name: string): void;
	onApply(confirmation: ApplyConfirmation): void;
	onConfirm(): void;
};

export function DesignerDialogs({
	modal,
	busy,
	blocked,
	error,
	onSaveChanges,
	onDiscard,
	onCancel,
	onRename,
	onApply,
	onConfirm,
}: Props): JSX.Element {
	return (
		<DesignerDialog busy={busy} cancel={onCancel}>
			{modal.kind === "guard" || modal.kind === "close" ? (
				<>
					<h2 id="designer-dialog-title">
						{modal.kind === "close"
							? modal.request.reason === "close-designer"
								? "Close Scoreboard Designer?"
								: "Close application?"
							: "Unsaved layout changes"}
					</h2>
					<p>Save your draft, discard it, or cancel navigation. Pending field edits count as unsaved work.</p>
					<div className="designer-actions">
						<Button type="button" disabled={busy || blocked} onClick={onSaveChanges}>
							Save changes
						</Button>
						<Button type="button" disabled={busy} onClick={onDiscard}>
							Discard
						</Button>
						<Button type="button" disabled={busy} onClick={onCancel}>
							Cancel
						</Button>
					</div>
				</>
			) : modal.kind === "rename" ? (
				<RenameDialog
					saved={modal.saved}
					busy={busy}
					cancel={onCancel}
					rename={(name) => onRename(modal.saved, name)}
				/>
			) : modal.kind === "apply" ? (
				<>
					<h2 id="designer-dialog-title">Apply layout to live output?</h2>
					<p>
						Published: <strong>{modal.confirmation.publishedName}</strong> ·{" "}
						{modal.confirmation.publishedWidth} × {modal.confirmation.publishedHeight}
					</p>
					<p>
						New selection: <strong>{modal.confirmation.targetName}</strong> · {modal.confirmation.targetWidth}{" "}
						× {modal.confirmation.targetHeight}
					</p>
					<p>
						{modal.confirmation.publishedWidth !== modal.confirmation.targetWidth ||
						modal.confirmation.publishedHeight !== modal.confirmation.targetHeight
							? "The OBS browser source dimensions will change. Update its width and height to match the new selection."
							: "The OBS browser source dimensions will stay the same."}
					</p>
					<p>
						Confirming publishes saved revision {modal.confirmation.expectedSavedRevision ?? "—"} against
						published revision {modal.confirmation.expectedPublishedRevision}. If either changes while you
						confirm, nothing will be published and you must review again.
					</p>
					<div className="designer-actions">
						<Button type="button" disabled={busy} onClick={() => onApply(modal.confirmation)}>
							Confirm and apply
						</Button>
						<Button type="button" disabled={busy} onClick={onCancel}>
							Cancel
						</Button>
					</div>
				</>
			) : (
				<>
					<h2 id="designer-dialog-title">{modal.title}</h2>
					<p>{modal.message}</p>
					<div className="designer-actions">
						<Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
							Confirm
						</Button>
						<Button type="button" disabled={busy} onClick={onCancel}>
							Cancel
						</Button>
					</div>
				</>
			)}
			{error && <p role="alert">{error}</p>}
		</DesignerDialog>
	);
}

function DesignerDialog({
	children,
	busy,
	cancel,
}: {
	children: ReactNode;
	busy: boolean;
	cancel(): void;
}): JSX.Element {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			className="designer-modal"
			aria-labelledby="designer-dialog-title"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) cancel();
			}}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					if (!busy) cancel();
				}
			}}
		>
			{children}
		</dialog>
	);
}

function RenameDialog({
	saved,
	busy,
	rename,
	cancel,
}: {
	saved: SavedLayout;
	busy: boolean;
	rename(name: string): void;
	cancel(): void;
}): JSX.Element {
	const [name, setName] = useState(saved.name);
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				rename(name);
			}}
		>
			<h2 id="designer-dialog-title">Rename saved layout</h2>
			<label>
				Layout name
				<Input autoFocus value={name} onChange={(event) => setName(event.target.value)} />
			</label>
			<div className="designer-actions">
				<Button type="submit" disabled={busy}>
					Rename
				</Button>
				<Button type="button" disabled={busy} onClick={cancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
