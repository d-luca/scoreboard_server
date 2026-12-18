import { ColorPicker } from "@/components/ui/ColorPicker";
import { Button } from "@/components/ui/Button/Button";
import { DraftInput } from "@/features/remote/RemoteControl/components/DraftInput";
import { useSettingsStore } from "@/lib/stores/settingsStore";
import type { TimerDirection } from "@/bindings/TimerDirection";
import React from "react";
import { LoadoutInput } from "../LoadoutInput";
import { SectionHeading } from "../SectionHeading";
import { Field } from "../Field";
import { INPUT_CLASS } from "../constants";
import { invoke } from "@tauri-apps/api/core";
import { TeamLogoImage } from "@/components/TeamLogoImage";

export function ScoreboardTab(): React.JSX.Element {
	const settings = useSettingsStore((store) => store.settings)!;
	const set = useSettingsStore((store) => store.set);
	const [logoError, setLogoError] = React.useState<string | null>(null);

	const commit = (patch: Parameters<typeof set>[0]): void => {
		void set(patch).catch(() => undefined);
	};

	return (
		<div className="mx-auto flex max-w-2xl flex-col gap-6">
			<section className="flex flex-col gap-3" aria-labelledby="settings-teams">
				<SectionHeading id="settings-teams">Teams</SectionHeading>
				<div className="grid gap-4 sm:grid-cols-2">
					<Field label="Team Home Name" htmlFor="team-home-name">
						<DraftInput
							id="team-home-name"
							className={INPUT_CLASS}
							maxLength={32}
							value={settings.teamHomeName}
							onCommit={(value) => {
								if (!value.trim()) return false;
								commit({ teamHomeName: value });
							}}
						/>
					</Field>
					<Field label="Team Away Name" htmlFor="team-away-name">
						<DraftInput
							id="team-away-name"
							className={INPUT_CLASS}
							maxLength={32}
							value={settings.teamAwayName}
							onCommit={(value) => {
								if (!value.trim()) return false;
								commit({ teamAwayName: value });
							}}
						/>
					</Field>
				</div>
				<div className="grid gap-4 sm:grid-cols-2">
					{(
						[
							{ side: "home", id: settings.teamHomeLogoId, label: "Home logo" },
							{ side: "away", id: settings.teamAwayLogoId, label: "Away logo" },
						] as const
					).map(({ side, id, label }) => (
						<Field key={side} label={label}>
							<div className="flex items-center gap-3">
								<TeamLogoImage
									id={id}
									alt=""
									className="border-app-secondary size-12 rounded border object-contain"
								/>
								<div className="flex gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => {
											setLogoError(null);
											void invoke<string | null>("team_logo_select").then(
												(logoId) => {
													if (logoId) {
														void set({ [side === "home" ? "teamHomeLogoId" : "teamAwayLogoId"]: logoId })
															.then(() => setLogoError(null))
															.catch((error: unknown) => setLogoError(String(error)));
													}
												},
												(error: unknown) => setLogoError(String(error)),
											);
										}}
									>
										{id ? "Replace logo" : "Choose logo"}
									</Button>
									{id && (
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												void set({
													[side === "home" ? "teamHomeLogoId" : "teamAwayLogoId"]: null,
												}).catch((error: unknown) => setLogoError(String(error)));
											}}
										>
											Remove
										</Button>
									)}
								</div>
							</div>
						</Field>
					))}
				</div>
				{logoError && (
					<p className="text-error-400 text-xs" role="alert">
						{logoError}
					</p>
				)}
				<div className="grid gap-4 sm:grid-cols-2">
					<Field label="Home Color">
						<ColorPicker
							value={settings.teamHomeColor}
							onChange={(color) => commit({ teamHomeColor: color })}
						/>
					</Field>
					<Field label="Away Color">
						<ColorPicker
							value={settings.teamAwayColor}
							onChange={(color) => commit({ teamAwayColor: color })}
						/>
					</Field>
				</div>
			</section>

			<section className="flex flex-col gap-3" aria-labelledby="settings-half">
				<SectionHeading id="settings-half">Half</SectionHeading>
				<Field label="Half Prefix" htmlFor="half-prefix">
					<DraftInput
						id="half-prefix"
						className={INPUT_CLASS}
						maxLength={24}
						value={settings.halfPrefix}
						onCommit={(value) => commit({ halfPrefix: value })}
					/>
				</Field>
			</section>

			<section className="flex flex-col gap-3" aria-labelledby="settings-loadouts">
				<SectionHeading id="settings-loadouts">Timer</SectionHeading>
				<Field label="Direction">
					<div className="flex gap-2" role="group" aria-label="Timer direction">
						{(
							[
								{ value: "down", label: "▼ Countdown" },
								{ value: "up", label: "▲ Count up" },
							] as const satisfies ReadonlyArray<{ value: TimerDirection; label: string }>
						).map(({ value, label }) => {
							const active = settings.timerDirection === value;
							return (
								<Button
									key={value}
									type="button"
									variant={active ? "default" : "outline"}
									aria-pressed={active}
									className="flex-1"
									onClick={() => {
										if (!active) commit({ timerDirection: value });
									}}
								>
									{label}
								</Button>
							);
						})}
					</div>
					<p className="text-app-tertiary text-xs">
						Countdown buzzes at 00:00. Count up starts from 00:00 and freezes at 99:59:59. Switching pauses
						the timer and keeps the current value.
					</p>
				</Field>
				<p className="text-app-tertiary text-xs">
					Durations applied by the L1–L3 buttons. Accepts <code>MM:SS</code>, <code>M:SS</code> or bare
					seconds.
				</p>
				<div className="grid gap-4 sm:grid-cols-3">
					{([0, 1, 2] as const).map((index) => (
						<Field key={index} label={`Loadout ${index + 1}`} htmlFor={`loadout-${index + 1}`}>
							<LoadoutInput
								id={`loadout-${index + 1}`}
								value={settings.timerLoadouts[index]}
								onCommit={(seconds) => {
									const next = [...settings.timerLoadouts] as [number, number, number];
									next[index] = seconds;
									commit({ timerLoadouts: next });
								}}
							/>
						</Field>
					))}
				</div>
			</section>

			<section className="flex flex-col gap-3" aria-labelledby="settings-appearance">
				<SectionHeading id="settings-appearance">Appearance</SectionHeading>
				<label className="flex items-center gap-3 text-sm">
					<input
						type="checkbox"
						className="size-4"
						checked={settings.scoreAnimationEnabled}
						onChange={(event) =>
							void set({ scoreAnimationEnabled: event.target.checked }).catch(() => undefined)
						}
					/>
					Classic score animation
				</label>
				<p className="text-app-tertiary text-xs">
					Controls rolling digits on the Classic board and single-value outputs. Custom scoreboard layouts use
					the independent animation choice configured for each score in the designer.
				</p>
			</section>
		</div>
	);
}
