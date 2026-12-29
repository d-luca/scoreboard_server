import type { JSX } from "react";
import { CommitField } from "../../features/scoreboardDesigner/Fields";
import type { Draft } from "../../features/scoreboardDesigner/draft";
import type { DraftHistory } from "../../features/scoreboardDesigner/history";
import type { PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";
import type { LayoutLibrarySnapshot } from "../../bindings/LayoutLibrarySnapshot";
import type { SavedLayout } from "../../bindings/SavedLayout";
import { DesignerRibbon, RibbonButton, RibbonGroup } from "./DesignerRibbon";

type Props = {
	library: LayoutLibrarySnapshot | null;
	draft: Draft | null;
	saved: SavedLayout | null | undefined;
	published: LayoutLibrarySnapshot["published"]["selection"] | undefined;
	history: DraftHistory;
	edits: PendingEdits;
	pendingCount: number;
	dirty: boolean;
	busy: boolean;
	modalOpen: boolean;
	blocked: boolean;
	stale: boolean;
	protectedSource: boolean;
	applyDisabledReason: string | undefined;
	ribbonDisabled: boolean;
	onSelectLayout(id: string): void;
	onDraftNameCommit(name: string): void;
	onNewBlank(): void;
	onNewStarter(): void;
	onUndo(): void;
	onRedo(): void;
	onSave(): void;
	onApply(): void;
	onRename(): void;
	onDuplicate(): void;
	onDelete(): void;
	onReload(): void;
};

export function DesignerHeader({
	library,
	draft,
	saved,
	published,
	history,
	edits,
	pendingCount,
	dirty,
	busy,
	modalOpen,
	blocked,
	stale,
	protectedSource,
	applyDisabledReason,
	ribbonDisabled,
	onSelectLayout,
	onDraftNameCommit,
	onNewBlank,
	onNewStarter,
	onUndo,
	onRedo,
	onSave,
	onApply,
	onRename,
	onDuplicate,
	onDelete,
	onReload,
}: Props): JSX.Element {
	return (
		<header className="designer-header">
			<div className="designer-header-summary">
				<div className="designer-heading">
					<h1>Scoreboard Designer</h1>
					<span>
						Current Published Layout:{" "}
						{published?.kind === "custom"
							? `${published.sourceName} · revision ${published.sourceRevision}`
							: "Classic"}
					</span>
				</div>
				<fieldset className="designer-layout-controls" disabled={busy || !library || modalOpen}>
					<label>
						Selected Layout:{" "}
						<select
							aria-label="Selected Layout"
							value={draft ? (saved?.id ?? "draft") : "classic"}
							onChange={(event) => onSelectLayout(event.target.value)}
						>
							<option value="classic">Classic (protected)</option>
							{draft && !saved && <option value="draft">{draft.name} (private draft)</option>}
							{library?.entries.map((entry) => (
								<option key={entry.id} value={entry.id}>
									{entry.name}
								</option>
							))}
						</select>
					</label>
					{draft && !saved && (
						<CommitField
							id="draft-name"
							label="Layout name"
							value={draft.name}
							edits={edits}
							onCommit={onDraftNameCommit}
						/>
					)}
				</fieldset>
			</div>
			<DesignerRibbon disabled={ribbonDisabled}>
				<RibbonGroup label="Create">
					<RibbonButton icon="blank" onClick={onNewBlank}>
						New Blank
					</RibbonButton>
					<RibbonButton icon="starter" onClick={onNewStarter}>
						New Starter
					</RibbonButton>
				</RibbonGroup>
				<RibbonGroup label="Editing">
					<RibbonButton
						icon="undo"
						disabled={!draft || (history.past.length === 0 && pendingCount === 0)}
						onClick={onUndo}
					>
						Undo
					</RibbonButton>
					<RibbonButton icon="redo" disabled={!draft || history.future.length === 0} onClick={onRedo}>
						Redo
					</RibbonButton>
					<RibbonButton icon="save" disabled={!draft || !dirty || blocked || Boolean(stale)} onClick={onSave}>
						Save
					</RibbonButton>
				</RibbonGroup>
				<RibbonGroup label="Live Output">
					<RibbonButton icon="apply" variant="default" disabledReason={applyDisabledReason} onClick={onApply}>
						Apply
					</RibbonButton>
				</RibbonGroup>
				<RibbonGroup label="Manage Layouts">
					<RibbonButton icon="rename" disabled={!saved || blocked} onClick={onRename}>
						Rename
					</RibbonButton>
					<RibbonButton icon="duplicate" disabled={!saved} onClick={onDuplicate}>
						Duplicate
					</RibbonButton>
					<RibbonButton
						icon="delete"
						variant="destructive"
						disabled={!saved || Boolean(protectedSource) || blocked}
						onClick={onDelete}
					>
						Delete
					</RibbonButton>
					<RibbonButton icon="reload" onClick={onReload}>
						Reload
					</RibbonButton>
				</RibbonGroup>
			</DesignerRibbon>
		</header>
	);
}
