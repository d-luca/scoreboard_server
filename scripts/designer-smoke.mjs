async function checkRedBackground(button) {
	const background = await button.evaluate((element) => getComputedStyle(element).backgroundColor);
	if (background !== "rgb(220, 38, 38)")
		throw new Error(`Expected a red background for "${await button.textContent()}", got ${background}.`);
}

export async function chooseElementType(page, name) {
	await page.getByRole("combobox", { name: "Element type", exact: true }).click();
	await page.getByRole("option", { name, exact: true }).click();
}

function ribbonTooltip(button) {
	return button.evaluate((element) => {
		const { x, y, width, height } = element.getBoundingClientRect();
		return document
			.elementFromPoint(x + width / 2, y + height / 2)
			?.closest("[title]")
			?.getAttribute("title");
	});
}

export async function checkDesignerFooter(page) {
	const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
	const footer = page.locator(".designer-footer");
	const mode = page.getByRole("combobox", { name: "Preview data", exact: true });
	const edit = page.getByRole("button", { name: "Edit sample data", exact: true });
	const hide = page.getByRole("button", { name: "Hide sample data", exact: true });
	const help = footer.locator("summary");
	const sizes = [];
	try {
		for (const width of [1400, 1200, 960]) {
			await page.setViewportSize({ width, height: 800 });
			const collapsed = await footer.boundingBox();
			if (collapsed.height > 56)
				throw new Error(`Collapsed preview footer is too tall at ${width}px: ${collapsed.height}px.`);
			const [statusBounds, helpBounds, editBounds] = await Promise.all([
				footer.locator(".designer-layout-status").boundingBox(),
				help.boundingBox(),
				edit.boundingBox(),
			]);
			const verticalCenter = ({ y, height }) => y + height / 2;
			if (
				!statusBounds ||
				!helpBounds ||
				!editBounds ||
				statusBounds.x + statusBounds.width > helpBounds.x ||
				Math.abs(verticalCenter(statusBounds) - verticalCenter(helpBounds)) > 1 ||
				Math.abs(verticalCenter(editBounds) - verticalCenter(helpBounds)) > 1
			)
				throw new Error(`Layout badges were not inline to the left of Help & shortcuts at ${width}px.`);
			if ((await edit.getAttribute("aria-expanded")) !== "false")
				throw new Error("Sample toggle did not expose its collapsed state.");
			await help.press("Enter");
			if (!(await footer.getByText("Preview only. Save never publishes", { exact: false }).isVisible()))
				throw new Error("Preview guidance was not keyboard-accessible.");
			if (Math.abs((await footer.boundingBox()).height - collapsed.height) > 0.5)
				throw new Error("Opening preview help took space from the workspace.");
			await help.press("Enter");
			await edit.click();
			if ((await hide.getAttribute("aria-expanded")) !== "true")
				throw new Error("Sample toggle did not expose its expanded state.");
			const expanded = await footer.boundingBox();
			if (expanded.height > (width >= 1200 ? 116 : 172))
				throw new Error(`Expanded preview footer is too tall at ${width}px: ${expanded.height}px.`);
			const fields = await footer.locator(".designer-samples .designer-field").evaluateAll((elements) =>
				elements.map((element) => {
					const { left, right, top, bottom } = element.getBoundingClientRect();
					return { left, right, top, bottom };
				}),
			);
			if (
				fields.length !== 9 ||
				fields.some((field) => field.left < 0 || field.right > width || field.bottom > 800.5) ||
				new Set(fields.map((field) => Math.round(field.top))).size !== (width >= 1200 ? 1 : 2)
			)
				throw new Error(`Sample inputs were missing, clipped or wrapped incorrectly at ${width}px.`);
			await mode.selectOption("Live");
			if (await footer.locator(".designer-samples").count())
				throw new Error("Live preview still exposed sample inputs.");
			if ((await footer.boundingBox()).height > 56)
				throw new Error("Live preview did not use the compact toolbar.");
			await mode.selectOption("Sample");
			if (!(await hide.isVisible())) throw new Error("Sample expansion state was lost on mode switch.");
			await hide.click();
			sizes.push({ width, collapsed: collapsed.height, expanded: expanded.height });
		}
	} finally {
		await page.setViewportSize(viewport);
	}
	return sizes;
}

/**
 * Browser workflow proof with a revisioned IPC double. Native persistence is
 * covered separately by Rust tests.
 * Supply a Playwright Page and the Vite URL. No additional test runner required.
 */
export async function checkDesignerWorkflow(page, url) {
	await page.addInitScript(() => {
		const key = "__scoreboard_designer_p5_smoke__";
		const callbacks = new Map();
		const listeners = new Map();
		let next = 0;
		const initial = () => ({
			sessionId: "designer-smoke",
			storageRevision: 0,
			entries: [],
			published: { sessionId: "designer-smoke", revision: 0, selection: { kind: "classic" } },
			storageStatus: { state: "ready", code: null, message: null, recoveryToken: null, backupPath: null },
		});
		let library = JSON.parse(localStorage.getItem(key) ?? "null") ?? initial();
		const clone = (value) => structuredClone(value);
		const emit = (event, payload) => {
			for (const listener of listeners.values()) {
				if (listener.event === event)
					callbacks.get(listener.handler)?.({ event, id: listener.id, payload: clone(payload) });
			}
		};
		const state = {
			timer: 900,
			half: 1,
			halfPrefix: "PERIODO",
			teamHomeName: "REAL HOME",
			teamAwayName: "REAL AWAY",
			teamHomeScore: 4,
			teamAwayScore: 5,
			teamHomeColor: "#00FF00",
			teamAwayColor: "#FF0000",
			eventLogo: null,
			revision: 0,
			isTimerRunning: true,
			timerDirection: "down",
			timerLoadout1: 900,
			timerLoadout2: 2700,
			timerLoadout3: 1200,
		};
		const test = {
			calls: JSON.parse(sessionStorage.getItem(`${key}_calls`) ?? "[]"),
			failNext: null,
			nativeRequest: null,
			resolutions: [],
			requestClose: (reason) => {
				const previous = test.nativeRequest;
				test.nativeRequest = {
					requestId: previous?.requestId ?? crypto.randomUUID(),
					reason,
					acknowledged: previous?.acknowledged ?? false,
				};
				const request = test.nativeRequest;
				emit("designer:close-requested", request);
				return request.requestId;
			},
			timeoutClose: () => {
				const request = test.nativeRequest;
				test.nativeRequest = null;
				emit("designer:close-error", {
					requestId: request.requestId,
					message: "Designer close acknowledgement timed out; nothing was closed.",
				});
			},
			read: () => clone(library),
			reset: () => {
				library = initial();
				localStorage.removeItem(key);
				test.calls = [];
				test.nativeRequest = null;
				test.resolutions = [];
				sessionStorage.removeItem(`${key}_calls`);
			},
			externalChange: () => {
				library.entries[0].revision++;
				library.storageRevision++;
				localStorage.setItem(key, JSON.stringify(library));
				emit("layouts:library-changed", {
					sessionId: library.sessionId,
					storageRevision: library.storageRevision,
				});
			},
		};
		window.__DESIGNER_SMOKE__ = test;
		window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined };
		window.__TAURI_INTERNALS__ = {
			transformCallback: (callback) => {
				callbacks.set(++next, callback);
				return next;
			},
			unregisterCallback: (id) => callbacks.delete(id),
			invoke: async (command, args = {}) => {
				test.calls.push(command);
				sessionStorage.setItem(`${key}_calls`, JSON.stringify(test.calls));
				if (command === "plugin:event|listen") {
					listeners.set(++next, { id: next, event: args.event, handler: args.handler });
					return next;
				}
				if (command === "plugin:event|unlisten") {
					listeners.delete(args.eventId);
					return;
				}
				if (command === "sb_get_state") return clone(state);
				if (command === "settings_get") return { scoreAnimationEnabled: true };
				if (command === "layouts_get") return clone(library);
				if (command === "designer_ready") return;
				if (command === "designer_close_prompt_opened" || command === "designer_resolve_close") {
					if (test.nativeRequest?.requestId !== args.requestId)
						throw { code: "invalid-request", message: "Stale close request." };
					if (command === "designer_close_prompt_opened") {
						test.nativeRequest.acknowledged = true;
					} else {
						test.resolutions.push({ ...test.nativeRequest, decision: args.decision });
						test.nativeRequest = null;
					}
					return;
				}
				if (command === "layouts_apply") {
					if (library.published.revision !== args.expectedPublishedRevision)
						throw {
							code: "revision-conflict",
							message: "Published layout changed",
							expectedRevision: args.expectedPublishedRevision,
							actualRevision: library.published.revision,
						};
					let selection;
					let affectedId = null;
					if (args.selection.kind === "classic") {
						selection = { kind: "classic" };
					} else {
						const entry = library.entries.find((candidate) => candidate.id === args.selection.id);
						if (!entry || entry.revision !== args.selection.expectedRevision)
							throw {
								code: "revision-conflict",
								message: "Saved layout changed",
								expectedRevision: args.selection.expectedRevision,
								actualRevision: entry?.revision ?? null,
							};
						affectedId = entry.id;
						selection = {
							kind: "custom",
							sourceId: entry.id,
							sourceRevision: entry.revision,
							sourceName: entry.name,
							root: clone(entry.definition.root),
						};
					}
					if (JSON.stringify(selection) !== JSON.stringify(library.published.selection)) {
						library.published = {
							sessionId: library.sessionId,
							revision: library.published.revision + 1,
							selection,
						};
						library.storageRevision++;
						localStorage.setItem(key, JSON.stringify(library));
						emit("layouts:library-changed", {
							sessionId: library.sessionId,
							storageRevision: library.storageRevision,
						});
					}
					return { library: clone(library), affectedId };
				}
				if (!["layouts_create", "layouts_save", "layouts_rename", "layouts_delete"].includes(command))
					throw new Error(`Unexpected IPC command: ${command}`);
				if (test.failNext) {
					const error = test.failNext;
					test.failNext = null;
					throw error;
				}
				let affectedId = args.id;
				if (command === "layouts_create") {
					affectedId = crypto.randomUUID();
					library.entries.push({
						id: affectedId,
						revision: 1,
						name: args.name.trim(),
						definition: clone(args.definition),
					});
				} else {
					const entry = library.entries.find((entry) => entry.id === args.id);
					if (!entry || entry.revision !== args.expectedRevision)
						throw {
							code: "revision-conflict",
							message: "Stale layout",
							expectedRevision: args.expectedRevision,
							actualRevision: entry?.revision ?? null,
						};
					if (command === "layouts_delete")
						library.entries = library.entries.filter((entry) => entry.id !== args.id);
					else {
						entry.name = args.name.trim();
						if (command === "layouts_save") entry.definition = clone(args.definition);
						entry.revision++;
					}
				}
				library.storageRevision++;
				localStorage.setItem(key, JSON.stringify(library));
				emit("layouts:library-changed", {
					sessionId: library.sessionId,
					storageRevision: library.storageRevision,
				});
				return { library: clone(library), affectedId };
			},
		};
	});
	await page.goto(url);
	await page.waitForSelector(".designer-window");
	await page.evaluate(() => window.__DESIGNER_SMOKE__.reset());
	await page.reload();
	await checkDesignerFooter(page);
	const footer = page.locator(".designer-footer");
	const selectedLayout = page.getByRole("combobox", { name: "Selected Layout", exact: true });
	const heading = page.locator(".designer-heading");
	await footer.getByText("Classic · protected", { exact: true }).waitFor();
	await heading.getByText("Current Published Layout: Classic", { exact: true }).waitFor();
	if ((await selectedLayout.inputValue()) !== "classic")
		throw new Error("The designer did not default to Classic when Classic was published.");
	const commands = page.getByRole("group", { name: "Designer commands", exact: true });
	const collapse = page.getByRole("button", { name: "Collapse ribbon" });
	const expand = page.getByRole("button", { name: "Expand ribbon" });
	await commands.waitFor({ state: "visible" });
	if (await page.getByRole("tablist").count()) throw new Error("The designer still has command tabs.");
	for (const name of [
		"New Blank",
		"New Starter",
		"Undo",
		"Redo",
		"Save",
		"Apply",
		"Rename",
		"Duplicate",
		"Delete",
		"Reload",
	]) {
		const command = commands.getByRole("button", { name, exact: true });
		await command.waitFor({ state: "visible" });
		if (!(await ribbonTooltip(command)))
			throw new Error(`${name} did not expose a tooltip at its hover target.`);
	}
	const workspace = page.getByLabel("Layout workspace", { exact: true });
	const expandedWorkspace = await workspace.boundingBox();
	await collapse.click();
	await commands.waitFor({ state: "hidden" });
	if ((await expand.getAttribute("aria-expanded")) !== "false")
		throw new Error("The ribbon toggle did not report the collapsed state.");
	const collapsedWorkspace = await workspace.boundingBox();
	if (!expandedWorkspace || !collapsedWorkspace || collapsedWorkspace.height <= expandedWorkspace.height)
		throw new Error("Collapsing the ribbon did not make more room for the workspace.");
	if (!(await page.getByRole("combobox", { name: "Selected Layout", exact: true }).isVisible()))
		throw new Error("Collapsing the ribbon hid the layout selector.");

	await expand.press("Enter");
	await commands.waitFor({ state: "visible" });
	if ((await collapse.getAttribute("aria-expanded")) !== "true")
		throw new Error("The ribbon toggle did not report the expanded state.");
	const title = page.getByRole("heading", { name: "Scoreboard Designer", exact: true });
	await title.click();
	if (!(await commands.isVisible())) throw new Error("Clicking outside collapsed the ribbon.");
	for (const name of ["New Starter", "Apply"]) {
		const button = commands.getByRole("button", { name, exact: true });
		await button.hover();
		const { outlineStyle, transitionCount } = await button.evaluate((element) => ({
			outlineStyle: getComputedStyle(element).outlineStyle,
			transitionCount: element.getAnimations().filter((animation) => animation instanceof CSSTransition)
				.length,
		}));
		if (outlineStyle !== "solid" || transitionCount !== 0)
			throw new Error(`Hovering ${name} did not show a steady outline immediately.`);
	}
	await commands.getByRole("button", { name: "New Starter", exact: true }).click();
	const layers = page.getByRole("complementary", { name: "Layers", exact: true });
	await layers.getByRole("button", { name: "Period Number", exact: true }).waitFor();
	const clippedLabels = await layers
		.locator(".designer-tree .designer-element-label > span")
		.evaluateAll((labels) =>
			labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
		);
	if (clippedLabels.length)
		throw new Error(`The default Layers sidebar clips starter content: ${clippedLabels.join(", ")}.`);
	if (await layers.evaluate((sidebar) => sidebar.scrollWidth > sidebar.clientWidth))
		throw new Error("The starter layers require horizontal scrolling at the default sidebar width.");
	const selectStyles = await page
		.getByRole("combobox", { name: "Selected Layout", exact: true })
		.evaluate((select) => {
			const { backgroundColor, color, colorScheme } = getComputedStyle(select);
			const option = getComputedStyle(select.selectedOptions[0]);
			return {
				backgroundColor,
				color,
				colorScheme,
				optionBackground: option.backgroundColor,
				optionColor: option.color,
			};
		});
	if (
		selectStyles.colorScheme !== "dark" ||
		selectStyles.optionBackground !== selectStyles.backgroundColor ||
		selectStyles.optionColor !== selectStyles.color
	)
		throw new Error(`Layout dropdown options did not match the dark field: ${JSON.stringify(selectStyles)}.`);
	await page.getByLabel("Layout name", { exact: true }).fill("Broadcast test");
	await page.getByLabel("Output width", { exact: true }).fill("800");
	if ((await page.locator(".designer-scene").evaluate((scene) => scene.style.width)) !== "800px")
		throw new Error("Typing a valid number did not update the preview before blur.");
	const backgroundHex = page.getByLabel("Background hex", { exact: true });
	const backgroundPicker = page.getByLabel("Background hex color picker", { exact: true });
	await page.getByLabel("Background alpha", { exact: true }).fill("0.5");
	await backgroundHex.fill("#123456");
	await backgroundHex.press("Enter");
	const swatch = await backgroundPicker.boundingBox();
	if (!swatch || swatch.width !== 24 || swatch.height !== 24)
		throw new Error("Background picker did not render as a 24 px square.");
	if ((await backgroundPicker.inputValue()) !== "#123456")
		throw new Error("Background swatch did not follow the hex edit.");
	await backgroundPicker.fill("#a1b2c3");
	if ((await backgroundHex.inputValue()) !== "#A1B2C3")
		throw new Error("Background picker did not update the hex field.");
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	if ((await backgroundPicker.inputValue()) !== "#123456")
		throw new Error("Undo did not restore the Background swatch.");
	await page.getByRole("button", { name: "Redo", exact: true }).click();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().entries.length === 1);
	const first = await page.evaluate(() => window.__DESIGNER_SMOKE__.read().entries[0]);
	await footer.getByText("Saved appearance not applied", { exact: true }).waitFor();
	if (first.name !== "Broadcast test" || first.definition.root.width !== 800)
		throw new Error("Save did not persist the layout name and edited geometry.");
	const background = first.definition.root.background;
	if (background.kind !== "literal" || background.hex !== "#A1B2C3" || background.alpha !== 0.5)
		throw new Error("Save did not persist the picked Background color and original opacity.");
	const applyButton = page.getByRole("button", { name: "Apply", exact: true });
	if (await applyButton.isDisabled()) throw new Error("A clean saved layout should be applicable.");
	if ((await ribbonTooltip(applyButton)) !== "Publish the selected saved layout to live output.")
		throw new Error("Enabled Apply did not show its action without a disabled reason.");
	await applyButton.click();
	const applyDialog = page.getByRole("dialog");
	const applyDetails = await applyDialog.textContent();
	if (
		!applyDetails.includes("Published: Classic") ||
		!applyDetails.includes("Broadcast test") ||
		!applyDetails.includes("800 × 80") ||
		!applyDetails.includes("OBS browser source dimensions will change")
	)
		throw new Error("Apply confirmation omitted the source, dimensions or OBS warning.");
	await page.evaluate(() => window.__DESIGNER_SMOKE__.externalChange());
	await applyDialog.getByRole("button", { name: "Confirm and apply", exact: true }).click();
	await applyDialog.waitFor({ state: "hidden" });
	if (
		(await page.evaluate(
			() => window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
		)) !== 0
	)
		throw new Error("A stale saved revision was published after confirmation.");
	await page
		.getByRole("alert")
		.filter({ hasText: "saved layout changed while you were confirming" })
		.waitFor();
	await page.getByRole("button", { name: "Reload", exact: true }).click();

	await applyButton.click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
	if ((await page.evaluate(() => window.__DESIGNER_SMOKE__.read().published.selection.kind)) !== "classic")
		throw new Error("Cancelling Apply changed the publication.");
	await applyButton.click();
	await page.getByRole("dialog").getByRole("button", { name: "Confirm and apply", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().published.selection.kind === "custom");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	const afterApply = await page.evaluate(() => window.__DESIGNER_SMOKE__.read().published);
	if (
		afterApply.selection.sourceName !== "Broadcast test" ||
		afterApply.selection.root.width !== 800 ||
		afterApply.revision !== 1
	)
		throw new Error("Apply did not publish the exact saved snapshot.");
	await footer
		.getByText(`Saved · revision ${afterApply.selection.sourceRevision}`, { exact: true })
		.waitFor();
	await heading
		.getByText(`Current Published Layout: Broadcast test · revision ${afterApply.selection.sourceRevision}`, {
			exact: true,
		})
		.waitFor();
	for (const text of [
		"Saved appearance not applied",
		"Saved appearance matches publication",
		"Selected layout is the published source",
	]) {
		if (await page.getByText(text, { exact: true }).count())
			throw new Error(`Unexpected status after publishing the selected layout: ${text}.`);
	}

	await page.getByRole("button", { name: "Rename", exact: true }).click();
	await page.getByRole("dialog").getByLabel("Layout name", { exact: true }).fill("Broadcast renamed");
	await page.getByRole("dialog").getByRole("button", { name: "Rename", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().entries[0].name === "Broadcast renamed");
	const applyCount = await page.evaluate(
		() => window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
	);
	await applyButton.click();
	if (await page.getByRole("dialog").isVisible())
		throw new Error("Metadata-only publication unexpectedly opened an appearance confirmation.");
	await page.waitForFunction(
		() => window.__DESIGNER_SMOKE__.read().published.selection.sourceName === "Broadcast renamed",
	);
	await applyButton.click();
	if (
		(await page.evaluate(
			() => window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
		)) !==
		applyCount + 1
	)
		throw new Error("Identical Apply was not a no-op.");

	await page.getByLabel("Output width", { exact: true }).fill("");
	await page.getByRole("button", { name: "New Blank", exact: true }).click();
	const guardDialog = page.getByRole("dialog", { name: "Unsaved layout changes" });
	await guardDialog.waitFor();
	const actionBoxes = await guardDialog.getByRole("button").evaluateAll((buttons) =>
		buttons.map((button) => {
			const { left, right } = button.getBoundingClientRect();
			return { left, right };
		}),
	);
	if (actionBoxes.length !== 3 || actionBoxes.slice(1).some(({ left }, i) => left - actionBoxes[i].right < 4))
		throw new Error("The unsaved changes dialog did not leave space between its buttons.");
	await guardDialog.getByRole("button", { name: "Save changes", exact: true }).click();
	if (!(await page.getByRole("dialog").isVisible()))
		throw new Error("Invalid input allowed guarded navigation.");
	if (!(await page.getByRole("dialog").getByRole("alert").textContent()).includes("required"))
		throw new Error("Guarded Save failure was not visible.");
	await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
	if ((await page.getByLabel("Output width", { exact: true }).inputValue()) !== "")
		throw new Error("Cancel lost invalid pending input.");
	await page.getByLabel("Output width", { exact: true }).press("Escape");
	if ((await page.getByLabel("Output width", { exact: true }).inputValue()) !== "800")
		throw new Error("Escape did not restore the committed geometry.");
	await page.getByLabel("Output width", { exact: true }).fill("3841");
	if ((await page.getByLabel("Output width", { exact: true }).getAttribute("aria-invalid")) !== "true")
		throw new Error("Invalid numeric input was not marked immediately.");
	if ((await page.locator(".designer-scene").evaluate((scene) => scene.style.width)) !== "800px")
		throw new Error("Invalid numeric input changed the preview.");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	if ((await page.evaluate(() => window.__DESIGNER_SMOKE__.read().entries[0].definition.root.width)) !== 800)
		throw new Error("Invalid geometry reached storage.");
	await page.getByLabel("Output width", { exact: true }).press("Escape");
	const outputWidth = page.getByRole("spinbutton", { name: "Output width", exact: true });
	await outputWidth.fill("3840");
	await outputWidth.press("ArrowUp");
	if ((await outputWidth.inputValue()) !== "3840")
		throw new Error("Stepper exceeded the output width limit.");
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	if ((await outputWidth.inputValue()) !== "800") throw new Error("Undo did not restore the numeric edit.");

	await page.getByRole("button", { name: "Edit sample data", exact: true }).click();
	await page.getByLabel("Home color color picker", { exact: true }).fill("#fedcba");
	if ((await page.getByLabel("Home color", { exact: true }).inputValue()) !== "#fedcba")
		throw new Error("Sample picker did not update the hex field.");
	await page.getByLabel("Home name", { exact: true }).fill("PREVIEW ONLY");
	await page.getByLabel("Home name", { exact: true }).press("Enter");
	if (!(await page.getByRole("button", { name: "Save", exact: true }).isDisabled()))
		throw new Error("Sample changes made the definition dirty.");
	await page.getByRole("combobox", { name: "Preview data", exact: true }).selectOption("Live");
	await page.waitForFunction(() =>
		document.querySelector("[data-layout-live]")?.textContent.includes("REAL HOME"),
	);
	await page.getByRole("combobox", { name: "Preview data", exact: true }).selectOption("Sample");

	await page.getByRole("button", { name: "Duplicate", exact: true }).click();
	if ((await page.evaluate(() => window.__DESIGNER_SMOKE__.read().entries.length)) !== 1)
		throw new Error("Duplicate persisted before Save.");
	await page.getByLabel("Selected Layout", { exact: true }).selectOption("classic");
	await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().entries.length === 2);
	const copy = await page.evaluate(() => window.__DESIGNER_SMOKE__.read().entries[1]);
	const ids = new Set(first.definition.editor.layers.map((layer) => layer.nodeId));
	if (copy.definition.editor.layers.some((layer) => ids.has(layer.nodeId)))
		throw new Error("Duplicate retained source node ids.");
	await page.getByRole("button", { name: "Rename", exact: true }).click();
	await page.getByRole("dialog").getByLabel("Layout name", { exact: true }).fill("Renamed copy");
	await page.getByRole("dialog").getByRole("button", { name: "Rename", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().entries[1].name === "Renamed copy");
	const deleteButton = page.getByRole("button", { name: "Delete", exact: true });
	await checkRedBackground(deleteButton);
	await deleteButton.click();
	const confirmDelete = page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true });
	await checkRedBackground(confirmDelete);
	await confirmDelete.click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().entries.length === 1);

	await page.getByLabel("Selected Layout", { exact: true }).selectOption(first.id);
	const outputHeight = page.getByRole("spinbutton", { name: "Output height", exact: true });
	await outputHeight.fill("99");
	await outputHeight.press("ArrowUp");
	if ((await page.locator(".designer-scene").evaluate((scene) => scene.style.height)) !== "100px")
		throw new Error("Stepping a number did not update the preview before blur.");
	if (!(await applyButton.isDisabled())) throw new Error("Apply remained enabled for an unsaved draft.");
	if (!(await ribbonTooltip(applyButton))?.includes("Save or discard your unsaved changes"))
		throw new Error("Disabled Apply did not explain that the draft had unsaved changes.");
	await page.evaluate(() => {
		window.__DESIGNER_SMOKE__.failNext = { code: "storage-io", message: "Injected disk failure" };
	});
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.waitForFunction(() =>
		document.querySelector('[role="alert"]')?.textContent.includes("Injected disk failure"),
	);
	if ((await page.evaluate(() => window.__DESIGNER_SMOKE__.read().entries[0].definition.root.height)) !== 80)
		throw new Error("Failed Save changed storage.");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await page.waitForFunction(
		() => window.__DESIGNER_SMOKE__.read().entries[0].definition.root.height === 100,
	);
	await page.evaluate(() => window.__DESIGNER_SMOKE__.externalChange());
	await page.waitForFunction(() =>
		document.querySelector(".designer-window")?.textContent.includes("Your draft is preserved"),
	);
	if (!(await page.getByRole("button", { name: "Save", exact: true }).isDisabled()))
		throw new Error("A stale draft can still be saved.");
	if (
		!(await applyButton.isDisabled()) ||
		!(await ribbonTooltip(applyButton))?.includes("Reload the library")
	)
		throw new Error("Apply did not explain that the stale layout must be reloaded.");
	await page.getByRole("button", { name: "Reload", exact: true }).click();
	await page.waitForFunction(
		() => !document.querySelector(".designer-window")?.textContent.includes("Your draft is preserved"),
	);

	await page.getByRole("button", { name: "Timer", exact: true }).click();
	await page.getByRole("combobox", { name: "Parent", exact: true }).selectOption({ label: "Rendering area" });
	if ((await page.getByLabel("X", { exact: true }).inputValue()) !== "19")
		throw new Error("Reparenting failed to preserve global X.");
	await page.getByRole("button", { name: "Hide Timer", exact: true }).click();
	const elementType = page.getByRole("combobox", { name: "Element type", exact: true });
	await elementType.press("Enter");
	const elementList = page.getByRole("listbox");
	await elementList.waitFor();
	if (!(await elementList.getByRole("option", { name: "Timer (present)", exact: true }).isDisabled()))
		throw new Error("Hidden bindings became available for duplicate insertion.");
	const icons = await elementList
		.getByRole("option")
		.evaluateAll((options) =>
			options.map((option) => option.querySelector(".designer-element-label svg path")?.getAttribute("d")),
		);
	if (!icons.length || icons.some((icon) => !icon) || new Set(icons).size !== icons.length)
		throw new Error("Element types did not each have a distinct icon.");
	await page.keyboard.press("Escape");
	await elementList.waitFor({ state: "hidden" });
	await page.getByRole("button", { name: "Lock Timer", exact: true }).click();
	if (!(await page.getByLabel("Font size", { exact: true }).isDisabled()))
		throw new Error("Locked numeric properties are editable.");
	await page.getByRole("button", { name: "Unlock Timer", exact: true }).click();
	const removeElement = page.getByRole("button", { name: "Remove element", exact: true });
	await checkRedBackground(removeElement);
	await removeElement.click();
	await chooseElementType(page, "Timer");
	await page.getByRole("button", { name: "Add element", exact: true }).click();
	await page.getByRole("button", { name: "Home Score", exact: true }).click();
	await page.getByRole("combobox", { name: "Score animation", exact: true }).selectOption("rolling");
	await page.getByRole("combobox", { name: "Text colour source", exact: true }).selectOption("home");
	const textAlpha = page.getByRole("spinbutton", { name: "Text colour alpha", exact: true });
	await textAlpha.fill("0.6");
	await textAlpha.press("ArrowDown");
	await page.getByRole("combobox", { name: "Font family", exact: true }).selectOption("poppins");
	await page.getByRole("combobox", { name: "Font weight", exact: true }).selectOption("700");
	await page.getByRole("button", { name: "Rendering area", exact: true }).click();
	await chooseElementType(page, "Container");
	await page.getByRole("button", { name: "Add element", exact: true }).click();
	await page.getByLabel("Layer name", { exact: true }).fill("Flow proof");
	await page.getByLabel("Layer name", { exact: true }).press("Enter");
	await page.getByLabel("width", { exact: true }).fill("300");
	await page.getByLabel("width", { exact: true }).press("Enter");
	await page.getByLabel("height", { exact: true }).fill("120");
	await page.getByLabel("height", { exact: true }).press("Enter");
	await page.getByLabel("Padding left", { exact: true }).fill("10");
	await page.getByLabel("Padding left", { exact: true }).press("Enter");
	await page.getByRole("combobox", { name: "Layout mode", exact: true }).selectOption("row");
	await page.getByLabel("Gap", { exact: true }).fill("8");
	await page.getByLabel("Gap", { exact: true }).press("Enter");
	await chooseElementType(page, "Rectangle");
	await page.getByRole("button", { name: "Add element", exact: true }).click();
	await page.getByRole("combobox", { name: "width sizing", exact: true }).selectOption("fill");
	await page.getByRole("combobox", { name: "width sizing", exact: true }).selectOption("fixed");
	if ((await page.getByLabel("width", { exact: true }).inputValue()) !== "290")
		throw new Error("Fill-to-Fixed did not freeze the resolved width.");
	await page.getByRole("combobox", { name: "Background source", exact: true }).selectOption("away");
	const backgroundAlpha = page.getByRole("spinbutton", { name: "Background alpha", exact: true });
	await backgroundAlpha.fill("");
	await backgroundAlpha.pressSequentially("0.05");
	await page.getByLabel("Border width", { exact: true }).fill("2");
	await page.getByLabel("Border width", { exact: true }).press("Enter");
	await page.getByLabel("Layer name", { exact: true }).fill("Fill proof");
	await page.getByLabel("Layer name", { exact: true }).press("Enter");
	await page.getByRole("combobox", { name: "width sizing", exact: true }).selectOption("fill");
	await page.getByRole("combobox", { name: "height sizing", exact: true }).selectOption("fill");
	await page.getByRole("button", { name: "Flow proof", exact: true }).click();
	await page.getByRole("combobox", { name: "Layout mode", exact: true }).selectOption("free");
	await chooseElementType(page, "Text");
	await page.getByRole("button", { name: "Add element", exact: true }).click();
	await page.getByLabel("Static text", { exact: true }).fill("Line one\n\nLine two\n");
	await page.getByLabel("Static text", { exact: true }).press("Control+Enter");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await footer.getByText(/^Saved · revision /).waitFor();
	const styled = await page.evaluate(() => {
		const root = window.__DESIGNER_SMOKE__.read().entries[0].definition.root;
		const home = root.children[1].children.find((node) => node.binding === "home-score");
		const away = root.children[2].children.find((node) => node.binding === "away-score");
		const group = root.children.at(-1);
		return { home, away, group };
	});
	if (
		styled.home.animation !== "rolling" ||
		styled.away.animation !== "none" ||
		styled.home.textStyle.color.team !== "home" ||
		styled.home.textStyle.color.alpha !== 0.5 ||
		styled.home.textStyle.font.weight !== 700 ||
		styled.group.mode !== "free" ||
		styled.group.children[0].box.background.team !== "away" ||
		styled.group.children[0].box.background.alpha !== 0.05 ||
		styled.group.children[0].box.borderWidth !== 2 ||
		styled.group.children[1].text !== "Line one\n\nLine two\n"
	)
		throw new Error("Numeric/style/text inspector edits were not saved exactly.");
	await page.reload();
	await footer.getByText(/^Saved · revision /).waitFor();
	if ((await selectedLayout.inputValue()) !== first.id)
		throw new Error("Reopening the designer did not select the published layout.");
	await page.getByRole("button", { name: "Flow proof", exact: true }).click();
	await page.getByRole("combobox", { name: "Layout mode", exact: true }).selectOption("column");
	await page.getByRole("button", { name: "Fill proof", exact: true }).click();
	for (const axis of ["width", "height"]) {
		if ((await page.getByRole("combobox", { name: `${axis} sizing`, exact: true }).inputValue()) !== "fill")
			throw new Error(`Returning to flow after reopening did not restore ${axis} Fill.`);
	}
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await page.getByRole("button", { name: "Rendering area", exact: true }).click();
	if ((await page.getByLabel("Output height", { exact: true }).inputValue()) !== "100")
		throw new Error("Reload did not reopen the saved definition.");
	await page.getByLabel("Output width", { exact: true }).fill("900");
	await page.getByLabel("Selected Layout", { exact: true }).selectOption("classic");
	await page.getByRole("dialog").getByRole("button", { name: "Save changes", exact: true }).click();
	await page.getByLabel("Selected Layout", { exact: true }).selectOption(first.id);
	if ((await page.getByLabel("Output width", { exact: true }).inputValue()) !== "900")
		throw new Error("Guarded Save did not include pending input.");
	await page.getByLabel("Output height", { exact: true }).fill("120");
	await page.getByRole("button", { name: "Rename", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
	if (
		(await page.getByLabel("Output height", { exact: true }).inputValue()) !== "100" ||
		!(await page.getByRole("button", { name: "Save", exact: true }).isDisabled())
	)
		throw new Error("Discard before a cancelled library operation did not restore the baseline.");
	await page.getByLabel("Output width", { exact: true }).fill("901");
	await page.getByRole("button", { name: "New Blank", exact: true }).click();
	for (let index = 0; index < 6; index++) await page.keyboard.press("Tab");
	if (!(await page.evaluate(() => Boolean(document.activeElement.closest("dialog")))))
		throw new Error("Modal keyboard focus escaped into the editor.");
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	if ((await page.getByLabel("Output width", { exact: true }).inputValue()) !== "901")
		throw new Error("Cancelling a modal discarded the draft.");
	await page.getByRole("button", { name: "Reload", exact: true }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Discard", exact: true }).click();
	await footer.getByText(/^Saved · revision /).waitFor();

	await applyButton.click();
	await page.getByRole("dialog").getByRole("button", { name: "Confirm and apply", exact: true }).click();
	await page.waitForFunction(() => {
		const library = window.__DESIGNER_SMOKE__.read();
		const published = library.published.selection;
		return (
			published.kind === "custom" &&
			published.sourceId === library.entries[0].id &&
			published.sourceRevision === library.entries[0].revision &&
			published.root.width === library.entries[0].definition.root.width
		);
	});
	const beforeNoOp = await page.evaluate(
		() => window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
	);
	await applyButton.click();
	if (
		(await page.evaluate(
			() => window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
		)) !== beforeNoOp
	)
		throw new Error("Reapplying the identical saved selection was not a no-op.");
	await selectedLayout.selectOption("classic");
	await page.getByRole("button", { name: "Reload", exact: true }).click();
	await applyButton.click();
	const classicConfirmation = await page.getByRole("dialog").textContent();
	if (!classicConfirmation.includes("Broadcast renamed") || !classicConfirmation.includes("622 × 80"))
		throw new Error("Classic Apply did not confirm the prior source and output dimensions.");
	await page.getByRole("dialog").getByRole("button", { name: "Confirm and apply", exact: true }).click();
	await page.waitForFunction(() => window.__DESIGNER_SMOKE__.read().published.selection.kind === "classic");

	const result = await page.evaluate(() => ({
		entries: window.__DESIGNER_SMOKE__.read().entries.length,
		publication: window.__DESIGNER_SMOKE__.read().published.selection.kind,
		applyCommands: window.__DESIGNER_SMOKE__.calls.filter((command) => command === "layouts_apply").length,
		matchMutations: window.__DESIGNER_SMOKE__.calls.filter((command) => command === "sb_dispatch"),
	}));
	if (result.publication !== "classic" || result.applyCommands < 4 || result.matchMutations.length !== 0)
		throw new Error("Apply workflow did not publish layouts safely or changed authoritative match state.");
	return {
		...result,
		workflows:
			"pending/invalid input; Save/Discard/Cancel; field/modal Escape; modal focus; Sample/Live isolation; private Duplicate; Rename/Delete; failed Save; stale revision; Reload; Apply confirmation/cancel/stale revision/metadata-only/no-op/Classic; tree operations; numeric/flow/style/text inspector; reopen",
	};
}
