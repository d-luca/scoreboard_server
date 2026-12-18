import { useState, type JSX } from "react";
import { Button } from "../../components/ui/Button/Button";
import {
	displayName,
	elementChoices,
	findNode,
	flatten,
	isLocked,
	parentOf,
	type AddKind,
	type Draft,
	type DraftAction,
	type LayoutNode,
} from "./draft";

export function Layers({
	draft,
	change,
	select,
	remove,
}: {
	draft: Draft;
	change(action: DraftAction): void;
	select(id: string): void;
	remove(id: string): void;
}): JSX.Element {
	const [kind, setKind] = useState<AddKind>("container");
	const root = draft.definition.root;
	const node = findNode(root, draft.selectedId);
	const parent = parentOf(root, node.id);
	const excluded = new Set(flatten(node).map((item) => item.id));
	const bindings = new Set<string>(
		flatten(root).flatMap((item) =>
			item.kind === "value" ? [item.binding] : item.kind === "logo" ? [`${item.team}-logo`] : [],
		),
	);
	const locked = isLocked(draft.definition, node.id);
	const draw = (item: LayoutNode): JSX.Element => {
		const layer = draft.definition.editor.layers.find((layer) => layer.nodeId === item.id);
		const ancestorLocked = parentOf(root, item.id);
		const peers = ancestorLocked?.children ?? [];
		const position = peers.findIndex((peer) => peer.id === item.id);
		return (
			<li key={item.id}>
				<div className="designer-layer">
					<button
						type="button"
						className={item.id === draft.selectedId ? "selected" : ""}
						aria-current={item.id === draft.selectedId ? "true" : undefined}
						onClick={() => select(item.id)}
						title={layer?.label}
					>
						{layer?.label}
					</button>
					{item.kind !== "root" && (
						<>
							<button
								type="button"
								aria-label={`${item.hidden ? "Show" : "Hide"} ${layer?.label}`}
								title={item.hidden ? "Hidden — click to show" : "Visible — click to hide"}
								disabled={isLocked(draft.definition, item.id)}
								onClick={() => change({ type: "hide", id: item.id, hidden: !item.hidden })}
							>
								<Icon name={item.hidden ? "eyeOff" : "eye"} />
							</button>
							<button
								type="button"
								aria-label={`${layer?.locked ? "Unlock" : "Lock"} ${layer?.label}`}
								title={layer?.locked ? "Locked — click to unlock" : "Unlocked — click to lock"}
								disabled={Boolean(ancestorLocked && isLocked(draft.definition, ancestorLocked.id))}
								onClick={() => change({ type: "lock", id: item.id, locked: !layer?.locked })}
							>
								<Icon name={layer?.locked ? "lock" : "unlock"} />
							</button>
							<button
								type="button"
								aria-label={`Move up ${layer?.label}`}
								title="Move up"
								disabled={position <= 0 || isLocked(draft.definition, item.id)}
								onClick={() => change({ type: "reorder", id: item.id, delta: -1 })}
							>
								<Icon name="up" />
							</button>
							<button
								type="button"
								aria-label={`Move down ${layer?.label}`}
								title="Move down"
								disabled={position < 0 || position >= peers.length - 1 || isLocked(draft.definition, item.id)}
								onClick={() => change({ type: "reorder", id: item.id, delta: 1 })}
							>
								<Icon name="down" />
							</button>
						</>
					)}
				</div>
				{"children" in item && item.children.length > 0 && <ul>{item.children.map(draw)}</ul>}
			</li>
		);
	};
	return (
		<div className="designer-layers">
			<h2>Elements / Layers</h2>
			<label className="designer-field">
				<span>Element type</span>
				<select
					value={kind}
					onChange={(event) => {
						const next = elementChoices.find((choice) => choice === event.target.value);
						if (next) setKind(next);
					}}
				>
					{elementChoices.map((kind) => (
						<option key={kind} value={kind} disabled={bindings.has(kind)}>
							{displayName(kind)}
							{bindings.has(kind) ? " (present)" : ""}
						</option>
					))}
				</select>
			</label>
			<Button
				type="button"
				size="sm"
				disabled={locked || bindings.has(kind)}
				onClick={() => change({ type: "add", kind })}
			>
				Add element
			</Button>
			<ul className="designer-tree">{draw(root)}</ul>
			<fieldset disabled={node.kind === "root" || locked}>
				<legend>Selected element</legend>
				<label className="designer-field">
					<span>Parent</span>
					<select
						aria-label="Parent"
						value={parent?.id ?? root.id}
						onChange={(event) => change({ type: "reparent", id: node.id, parentId: event.target.value })}
					>
						{flatten(root)
							.filter((item) => "children" in item && !excluded.has(item.id))
							.map((item) => (
								<option key={item.id} value={item.id} disabled={isLocked(draft.definition, item.id)}>
									{draft.definition.editor.layers.find((layer) => layer.nodeId === item.id)?.label}
								</option>
							))}
					</select>
				</label>
				<Button type="button" variant="destructive" size="sm" onClick={() => remove(node.id)}>
					Remove element
				</Button>
			</fieldset>
		</div>
	);
}

const iconPaths = {
	eye: (
		<>
			<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
			<circle cx="8" cy="8" r="2" />
		</>
	),
	eyeOff: (
		<>
			<path d="M6.3 3.7A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2M10.1 11.9A6.3 6.3 0 0 1 8 12.5C4 12.5 1.5 8 1.5 8a11 11 0 0 1 2.6-3" />
			<path d="M2 2l12 12" />
		</>
	),
	lock: (
		<>
			<rect x="3" y="7" width="10" height="7" rx="1" />
			<path d="M5 7V5a3 3 0 0 1 6 0v2" />
		</>
	),
	unlock: (
		<>
			<rect x="3" y="7" width="10" height="7" rx="1" />
			<path d="M5 7V5a3 3 0 0 1 5.8-1" />
		</>
	),
	up: <path d="M4 10l4-4 4 4" />,
	down: <path d="M4 6l4 4 4-4" />,
};

function Icon({ name }: { name: keyof typeof iconPaths }): JSX.Element {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{iconPaths[name]}
		</svg>
	);
}
