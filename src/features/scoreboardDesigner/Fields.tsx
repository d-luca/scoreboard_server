import { useContext, useEffect, useId, useState, type JSX } from "react";
import { Input } from "../../components/ui/Input/Input";
import { PendingEditsContext, parseNumber, type PendingEdits } from "./pendingEdits";

/** Pending text is local, but registered so Save and navigation cannot overlook an uncommitted edit. */
export function CommitField({
	id,
	label,
	value,
	onCommit,
	edits,
	multiline = false,
	numeric,
	disabled = false,
	colorPicker = false,
}: {
	id: string;
	label: string;
	value: string;
	onCommit(value: string): string | void;
	edits: PendingEdits;
	multiline?: boolean;
	numeric?: { min: number; max: number; step: number };
	disabled?: boolean;
	colorPicker?: boolean;
}): JSX.Element {
	const [base, setBase] = useState(value);
	const [text, setText] = useState(value);
	const [error, setError] = useState<string | null>(null);
	if (base !== value) {
		setBase(value);
		setText(value);
		setError(null);
	}
	useEffect(() => () => edits.stage(id, null), [edits, id]);
	const commit = (raw: string): void => {
		try {
			const committed = onCommit(raw);
			// Keep the spelling being typed (such as 0.0) when our own commit updates the value.
			if (committed !== undefined) setBase(committed);
			edits.stage(id, null);
			setError(null);
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
			throw error;
		}
	};
	const props = {
		id,
		value: text,
		disabled,
		"aria-labelledby": `${id}-label`,
		"aria-invalid": Boolean(error),
		"aria-describedby": error ? `${id}-error` : undefined,
		onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
			const next = event.target.value;
			setText(next);
			setError(null);
			if (numeric && next !== value) {
				try {
					commit(next);
				} catch {
					edits.stage(id, () => commit(next));
				}
				return;
			}
			edits.stage(id, next === value ? null : () => commit(next));
		},
		onBlur: (): void => {
			if (numeric) {
				if (!error) setText(value);
				return;
			}
			if (text !== value) {
				try {
					commit(text);
				} catch {
					/* The field retains and displays the rejected input. */
				}
			}
		},
		onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				setText(value);
				setError(null);
				edits.stage(id, null);
			}
			if (event.key === "Enter" && (!multiline || event.ctrlKey)) {
				event.preventDefault();
				event.currentTarget.blur();
			}
		},
	};
	return (
		<div className={colorPicker ? "designer-field designer-color-field" : "designer-field"}>
			<label id={`${id}-label`} htmlFor={id}>
				{label}
			</label>
			{multiline ? (
				<textarea {...props} rows={4} />
			) : (
				<Input {...props} type={numeric ? "number" : "text"} {...numeric} />
			)}
			{colorPicker && (
				<input
					type="color"
					aria-label={`${label} color picker`}
					value={value}
					disabled={disabled}
					onChange={(event) => {
						try {
							commit(event.target.value);
							setText(value);
						} catch {
							/* The field displays the commit error. */
						}
					}}
				/>
			)}
			{error && (
				<small id={`${id}-error`} role="alert">
					{error}
				</small>
			)}
		</div>
	);
}

export function NumberField({
	value,
	min,
	max,
	integer,
	onCommit,
	...props
}: Omit<Parameters<typeof CommitField>[0], "value" | "onCommit" | "numeric" | "multiline" | "colorPicker"> & {
	value: number;
	min: number;
	max: number;
	integer?: boolean;
	onCommit(value: number): void;
}): JSX.Element {
	return (
		<CommitField
			{...props}
			numeric={{ min, max, step: integer ? 1 : 0.1 }}
			value={String(value)}
			onCommit={(raw) => {
				const parsed = parseNumber(raw, min, max, integer);
				if (parsed !== value) onCommit(parsed);
				return String(parsed);
			}}
		/>
	);
}

export function Choice<T extends string>({
	label,
	value,
	choices,
	onChange,
	disabled,
}: {
	label: string;
	value: T;
	choices: readonly T[];
	onChange(value: T): void;
	disabled?: boolean;
}): JSX.Element {
	const edits = useContext(PendingEditsContext);
	const [error, setError] = useState<string | null>(null);
	const errorId = useId();
	return (
		<label className="designer-field">
			<span>{label}</span>
			<select
				aria-label={label}
				aria-invalid={Boolean(error)}
				aria-describedby={error ? errorId : undefined}
				value={value}
				disabled={disabled}
				onChange={(event) => {
					const choice = choices.find((item) => item === event.target.value);
					if (choice === undefined) return;
					try {
						edits?.flush();
						onChange(choice);
						setError(null);
					} catch (error) {
						setError(error instanceof Error ? error.message : String(error));
					}
				}}
			>
				{choices.map((choice) => (
					<option key={choice} value={choice}>
						{choice}
					</option>
				))}
			</select>
			{error && (
				<small id={errorId} role="alert">
					{error}
				</small>
			)}
		</label>
	);
}
