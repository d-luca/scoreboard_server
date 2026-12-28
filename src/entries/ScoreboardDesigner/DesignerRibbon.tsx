import { useId, useState, type JSX, type ReactNode } from "react";
import { Button, type ButtonProps } from "../../components/ui/Button/Button";

const paths = {
	blank: "M5 3h9l5 5v13H5z M14 3v5h5",
	starter: "M3 5h18v14H3z M3 9h18 M12 9v10 M6 13h3 M15 13h3",
	undo: "m8 5-5 5 5 5 M3 10h11a5 5 0 0 1 0 10h-2",
	redo: "m16 5 5 5-5 5 M21 10H10a5 5 0 0 0 0 10h2",
	save: "M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-8h8v8",
	apply: "M4 4h16v12H4z M8 20h8 M12 16v4 m-3-9 2 2 4-5",
	rename: "m4 16 11-11 4 4L8 20H4z M13 7l4 4 M16 20h4",
	duplicate: "M8 8h12v12H8z M16 4H4v12",
	delete: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
	reload: "M20 4v5h-5 M20 9a8 8 0 1 0 0 6",
};

const descriptions = {
	blank: "Create a new layout with an empty canvas.",
	starter: "Create a new layout from the starter template.",
	undo: "Undo the last edit.",
	redo: "Redo the last undone edit.",
	save: "Save the current layout to the library without publishing it.",
	apply: "Publish the selected saved layout to live output.",
	rename: "Rename the selected saved layout.",
	duplicate: "Create an unsaved copy of the selected saved layout.",
	delete: "Delete the selected saved layout from the library.",
	reload: "Refresh the layout library and reopen the selected saved layout.",
} satisfies Record<keyof typeof paths, string>;

export function RibbonButton({
	icon,
	variant = "ghost",
	children,
	disabledReason,
	...props
}: Pick<ButtonProps, "variant" | "disabled" | "onClick" | "children"> & {
	icon: keyof typeof paths;
	disabledReason?: string;
}): JSX.Element {
	const tooltip = disabledReason ? `${descriptions[icon]} ${disabledReason}` : descriptions[icon];
	return (
		<div className="flex" title={tooltip}>
			<Button
				type="button"
				className="designer-ribbon-action transition-none"
				variant={variant}
				aria-description={tooltip}
				{...props}
				disabled={props.disabled || Boolean(disabledReason)}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<path d={paths[icon]} strokeLinecap="round" strokeLinejoin="round" />
				</svg>
				{children}
			</Button>
		</div>
	);
}

export function RibbonGroup({ label, children }: { label: string; children: ReactNode }): JSX.Element {
	return (
		<div className="designer-ribbon-group" role="group" aria-label={label}>
			<div className="designer-ribbon-actions">{children}</div>
			<span className="designer-ribbon-caption" aria-hidden="true">
				{label}
			</span>
		</div>
	);
}

export function DesignerRibbon({
	children,
	disabled,
}: {
	children: ReactNode;
	disabled: boolean;
}): JSX.Element {
	const id = useId();
	const [expanded, setExpanded] = useState(true);
	const toggleLabel = expanded ? "Collapse ribbon" : "Expand ribbon";

	return (
		<div className="designer-ribbon">
			<button
				type="button"
				className="designer-ribbon-toggle"
				aria-label={toggleLabel}
				title={toggleLabel}
				aria-expanded={expanded}
				aria-controls={id}
				onClick={() => setExpanded((value) => !value)}
			>
				<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
					<path
						d={expanded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"}
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			</button>
			<div id={id} hidden={!expanded}>
				<fieldset className="designer-ribbon-commands" aria-label="Designer commands" disabled={disabled}>
					{children}
				</fieldset>
			</div>
		</div>
	);
}
