import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";
import { Button, type ButtonProps } from "../../components/ui/Button/Button";

const tabs = ["Home", "Layout Library"] as const;
type RibbonTab = (typeof tabs)[number];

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

export function RibbonButton({
	icon,
	variant = "ghost",
	children,
	...props
}: Pick<ButtonProps, "variant" | "disabled" | "onClick" | "title" | "children"> & {
	icon: keyof typeof paths;
}): JSX.Element {
	return (
		<Button type="button" className="designer-ribbon-action" variant={variant} {...props}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
				<path d={paths[icon]} strokeLinecap="round" strokeLinejoin="round" />
			</svg>
			{children}
		</Button>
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
	commands,
	disabled,
}: {
	commands: Record<RibbonTab, ReactNode>;
	disabled: boolean;
}): JSX.Element {
	const id = useId();
	const ribbon = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState<RibbonTab>("Home");
	const [mode, setMode] = useState<"pinned" | "collapsed" | "temporary">("pinned");
	const activeIndex = tabs.indexOf(active);
	const expanded = mode !== "collapsed";
	const togglePinned = (): void => setMode((value) => (value === "pinned" ? "collapsed" : "pinned"));
	const toggleLabel =
		mode === "pinned" ? "Collapse ribbon" : mode === "temporary" ? "Pin ribbon open" : "Expand ribbon";

	const selectTab = (tab: RibbonTab): void => {
		setActive(tab);
		setMode((value) => (value === "collapsed" ? "temporary" : value));
	};

	useEffect(() => {
		if (mode !== "temporary") return;
		const dismissOutside = (event: PointerEvent): void => {
			if (event.target instanceof Node && !ribbon.current?.contains(event.target)) setMode("collapsed");
		};
		document.addEventListener("pointerdown", dismissOutside, true);
		return () => document.removeEventListener("pointerdown", dismissOutside, true);
	}, [mode]);

	return (
		<div
			ref={ribbon}
			className="designer-ribbon"
			data-mode={mode}
			onBlur={(event) => {
				if (
					mode === "temporary" &&
					event.relatedTarget instanceof Node &&
					!event.currentTarget.contains(event.relatedTarget)
				)
					setMode("collapsed");
			}}
			onKeyDown={(event) => {
				if (mode !== "temporary" || event.key !== "Escape") return;
				event.preventDefault();
				event.currentTarget.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();
				setMode("collapsed");
			}}
		>
			<div className="designer-ribbon-bar">
				<div
					role="tablist"
					aria-label="Designer commands"
					onKeyDown={(event) => {
						let next: number;
						switch (event.key) {
							case "ArrowLeft":
								next = (activeIndex - 1 + tabs.length) % tabs.length;
								break;
							case "ArrowRight":
								next = (activeIndex + 1) % tabs.length;
								break;
							case "Home":
								next = 0;
								break;
							case "End":
								next = tabs.length - 1;
								break;
							default:
								return;
						}
						event.preventDefault();
						selectTab(tabs[next]);
						event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
					}}
				>
					{tabs.map((tab, index) => (
						<button
							key={tab}
							type="button"
							role="tab"
							id={`${id}-tab-${index}`}
							aria-controls={`${id}-panel-${index}`}
							aria-selected={expanded && tab === active}
							tabIndex={tab === active ? 0 : -1}
							onClick={() => selectTab(tab)}
							onDoubleClick={togglePinned}
							title="Double-click to collapse or pin the ribbon open"
						>
							{tab}
						</button>
					))}
				</div>
				<button
					type="button"
					className="designer-ribbon-toggle"
					aria-label={toggleLabel}
					title={toggleLabel}
					aria-expanded={expanded}
					aria-controls={`${id}-panel-${activeIndex}`}
					onClick={togglePinned}
				>
					<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
						<path
							d={
								mode === "pinned"
									? "m6 15 6-6 6 6"
									: mode === "temporary"
										? "M8 4h8l-1 6 3 3v2H6v-2l3-3z M12 15v5"
										: "m6 9 6 6 6-6"
							}
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</button>
			</div>
			{tabs.map((tab, index) => (
				<div
					key={tab}
					role="tabpanel"
					className="designer-ribbon-panel"
					id={`${id}-panel-${index}`}
					aria-labelledby={`${id}-tab-${index}`}
					hidden={!expanded || tab !== active}
				>
					<fieldset disabled={disabled}>{commands[tab]}</fieldset>
				</div>
			))}
		</div>
	);
}
