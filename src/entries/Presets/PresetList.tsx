import { PencilIcon } from "@/components/icons/PencilIcon";
import { PlusIcon } from "@/components/icons/PlusIcon";
import { Button } from "@/components/ui/Button/Button";
import { cn } from "@/lib/utils";
import React from "react";

export function PresetColorSwatch({ color }: { color: string }): React.JSX.Element {
	return (
		<span
			aria-hidden="true"
			className="h-3.5 w-3.5 shrink-0 rounded-sm border border-black/20"
			style={{ backgroundColor: color }}
		/>
	);
}

export interface PresetListItem {
	id: string;
	primary: string;
	/** Color chips shown on the right (one for teams, two for fixtures). */
	swatches: string[];
	groupId?: string | null;
}

/**
 * Live, unsaved draft shown in the list before it is confirmed with Save.
 * A brand-new draft has `id: undefined`; an edit targets an existing row.
 */
export interface PresetPendingItem {
	id?: string;
	primary: string;
	swatches: string[];
	groupId?: string | null;
}

export interface PresetListGroup {
	id: string;
	name: string;
}

interface PresetListProps {
	/** Used in the empty state: "No teams yet." / "No matches yet." */
	noun: string;
	items: PresetListItem[];
	/**
	 * The in-progress draft, if any. A new draft renders an extra row at the
	 * bottom (where the backend appends saved entries); a modified draft
	 * replaces the existing row's display and badges it.
	 */
	pending: PresetPendingItem | null;
	selectedId: string | null;
	creating: boolean;
	createLabel: string;
	groups?: PresetListGroup[];
	onSelect(id: string): void;
	onCreate(): void;
	onCreateGroup?(): void;
	onRenameGroup?(id: string): void;
	onDeleteGroup?(id: string): void;
}

interface PresetListRow extends PresetListItem {
	/** No saved entry backs this row yet — it is purely the draft. */
	preview: boolean;
	/** The draft changed something on an existing entry. */
	modified: boolean;
	/** The draft is a not-yet-saved new entry. */
	brandNew: boolean;
}

/** Merge saved items with the pending draft into display rows. */
function rowsOf(items: PresetListItem[], pending: PresetPendingItem | null): PresetListRow[] {
	const rows = items.map((item) => {
		// A draft editing this row replaces its display and badges it.
		const isPending = pending !== null && pending.id === item.id;
		return isPending
			? {
					...item,
					primary: pending.primary,
					swatches: pending.swatches,
					groupId: pending.groupId,
					preview: false,
					modified: true,
					brandNew: false,
				}
			: { ...item, preview: false, modified: false, brandNew: false };
	});
	// A draft for a not-yet-saved entry appends its own row at the bottom —
	// the same spot the backend uses for new records, so no jump on save.
	if (pending !== null && pending.id === undefined) {
		rows.push({
			id: "__pending__",
			primary: pending.primary,
			swatches: pending.swatches,
			groupId: pending.groupId,
			preview: true,
			modified: false,
			brandNew: true,
		});
	}
	return rows;
}

/**
 * Shared master column for the Presets window: selectable list
 * with color swatches plus a create button underneath. Unsaved drafts appear
 * inline — a new one as a "new" badge row, an edit as a "modified" badge.
 */
export function PresetList({
	noun,
	items,
	pending,
	selectedId,
	creating,
	createLabel,
	groups,
	onSelect,
	onCreate,
	onCreateGroup,
	onRenameGroup,
	onDeleteGroup,
}: PresetListProps): React.JSX.Element {
	const rows = rowsOf(items, pending);
	const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() => new Set());
	const sections = groups
		? [{ id: null, name: "Ungrouped" }, ...groups.map((group) => ({ id: group.id, name: group.name }))]
		: null;

	return (
		<aside className="flex w-64 shrink-0 flex-col gap-2">
			<div className="border-app-secondary flex-1 overflow-auto rounded-md border">
				{rows.length === 0 && !groups?.length ? (
					<p className="text-app-tertiary p-3 text-xs">No {noun} yet.</p>
				) : sections ? (
					<div className="divide-app-secondary divide-y">
						{sections.map((section) => {
							const sectionRows = rows.filter((row) => (row.groupId ?? null) === section.id);
							const sectionKey = section.id ?? "__ungrouped__";
							const collapsed = collapsedGroups.has(sectionKey);
							return (
								<section key={sectionKey}>
									<div
										className={cn(
											"bg-app-secondary flex items-center justify-between gap-2 border-l-4 py-2 pr-3 pl-2 text-xs",
											section.id === null ? "border-app-primary" : "border-primary-400",
										)}
									>
										<button
											type="button"
											className="text-app-primary flex min-w-0 items-center gap-1.5 text-left font-semibold tracking-wide uppercase"
											aria-expanded={!collapsed}
											title={collapsed ? "Expand group" : "Collapse group"}
											onClick={() =>
												setCollapsedGroups((previous) => {
													const next = new Set(previous);
													if (collapsed) next.delete(sectionKey);
													else next.add(sectionKey);
													return next;
												})
											}
										>
											<svg
												aria-hidden="true"
												viewBox="0 0 12 12"
												className={cn(
													"text-app-tertiary h-3 w-3 shrink-0 transition-transform",
													!collapsed && "rotate-90",
												)}
											>
												<path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
											</svg>
											<span className={cn("truncate", section.id === null && "text-app-tertiary italic")}>
												{section.name}
											</span>
											<span className="bg-app-tertiary text-app-secondary shrink-0 rounded-full px-1.5 text-[10px] font-medium tracking-normal">
												{sectionRows.length}
											</span>
										</button>
										{section.id !== null && (
											<span className="text-app-tertiary flex shrink-0 gap-2 font-medium">
												<button
													type="button"
													className="hover:text-app-primary"
													onClick={() => onRenameGroup?.(section.id)}
												>
													Rename
												</button>
												<button
													type="button"
													className="text-error-400 hover:text-error-300"
													onClick={() => onDeleteGroup?.(section.id)}
												>
													Delete
												</button>
											</span>
										)}
									</div>
									{!collapsed && sectionRows.length > 0 && (
										<ul className="divide-app-secondary border-app-secondary ml-3 divide-y border-l">
											{sectionRows.map((row) => {
												const active = row.preview ? creating : selectedId === row.id;
												return (
													<li key={row.id}>
														<button
															type="button"
															disabled={row.preview}
															onClick={() => onSelect(row.id)}
															aria-current={active ? "true" : undefined}
															className={cn(
																"flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors",
																active
																	? "bg-app-tertiary text-app-primary"
																	: "text-app-secondary hover:bg-surface-primary hover:text-app-primary",
															)}
														>
															<span className="flex min-w-0 items-center gap-1.5">
																<span className="truncate">{row.primary}</span>
																{row.brandNew && (
																	<span className="text-primary-400 flex shrink-0 items-center gap-0.5 text-[11px] font-medium">
																		<PlusIcon className="h-3 w-3" />
																		new
																	</span>
																)}
																{row.modified && (
																	<span className="text-warning-400 flex shrink-0 items-center gap-0.5 text-[11px] font-medium">
																		<PencilIcon className="h-3 w-3" />
																		modified
																	</span>
																)}
															</span>
															<span className="flex shrink-0 gap-1">
																{row.swatches.map((color, index) => (
																	<PresetColorSwatch key={index} color={color} />
																))}
															</span>
														</button>
													</li>
												);
											})}
										</ul>
									)}
								</section>
							);
						})}
					</div>
				) : (
					<ul className="divide-app-secondary divide-y">
						{rows.map((row) => {
							// The row whose draft is open stays highlighted; a dirty
							// one additionally shows its "new"/"modified" badge.
							const active = row.preview ? creating : selectedId === row.id;
							return (
								<li key={row.id}>
									<button
										type="button"
										disabled={row.preview}
										onClick={() => onSelect(row.id)}
										aria-current={active ? "true" : undefined}
										className={cn(
											"flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors",
											active
												? "bg-app-tertiary text-app-primary"
												: "text-app-secondary hover:bg-surface-primary hover:text-app-primary",
										)}
									>
										<span className="flex min-w-0 items-center gap-1.5">
											<span className="truncate">{row.primary}</span>
											{row.brandNew && (
												<span className="text-primary-400 flex shrink-0 items-center gap-0.5 text-[11px] font-medium">
													<PlusIcon className="h-3 w-3" />
													new
												</span>
											)}
											{row.modified && (
												<span className="text-warning-400 flex shrink-0 items-center gap-0.5 text-[11px] font-medium">
													<PencilIcon className="h-3 w-3" />
													modified
												</span>
											)}
										</span>
										<span className="flex shrink-0 gap-1">
											{row.swatches.map((color, index) => (
												<PresetColorSwatch key={index} color={color} />
											))}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				)}
			</div>
			<Button type="button" variant="outline" size="sm" onClick={onCreate}>
				{createLabel}
			</Button>
			{onCreateGroup && (
				<Button type="button" variant="outline" size="sm" onClick={onCreateGroup}>
					+ New group
				</Button>
			)}
		</aside>
	);
}
