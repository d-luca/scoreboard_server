import type { JSX } from "react";
import type { LayoutRenderInputs } from "../../lib/layouts/bindings";
import { Inspector } from "../../features/scoreboardDesigner/Inspector";
import { Layers } from "../../features/scoreboardDesigner/Layers";
import { Preview, type WorkspaceEditing } from "../../features/scoreboardDesigner/Preview";
import type { Draft, DraftAction } from "../../features/scoreboardDesigner/draft";
import type { PendingEdits } from "../../features/scoreboardDesigner/pendingEdits";

type Props = {
	draft: Draft | null;
	inputs: LayoutRenderInputs;
	disabled: boolean;
	edits: PendingEdits;
	change(action: DraftAction): void;
	remove(id: string): void;
	editing: WorkspaceEditing;
};

export function DesignerWorkspace({
	draft,
	inputs,
	disabled,
	edits,
	change,
	remove,
	editing,
}: Props): JSX.Element {
	return (
		<div className="designer-body">
			<aside className="designer-sidebar designer-left" aria-label="Layers">
				<fieldset disabled={disabled}>
					{draft ? (
						<Layers
							draft={draft}
							change={change}
							select={(id) => change({ type: "select", id })}
							remove={remove}
						/>
					) : (
						<p>Classic cannot be edited, duplicated or deleted. Create a Blank or Starter layout.</p>
					)}
				</fieldset>
			</aside>
			<Preview draft={draft} inputs={inputs} disabled={disabled} editing={editing} />
			<aside className="designer-sidebar designer-right" aria-label="Properties">
				<fieldset disabled={disabled}>
					{draft ? (
						<Inspector key={draft.key} draft={draft} edits={edits} change={change} />
					) : (
						<p>Classic output: 622 × 80. Protected built-in layout.</p>
					)}
				</fieldset>
			</aside>
		</div>
	);
}
