import { describe, expect, it } from "vitest";
import type { LayoutLibrarySnapshot } from "../../bindings/LayoutLibrarySnapshot";
import type { SavedLayout } from "../../bindings/SavedLayout";
import { blank } from "../../lib/layouts/templates";
import { instantiateDefinition, newDraft, openDraft } from "./draft";
import { applyConfirmationStaleMessage, planApply } from "./applyLayout";

function savedLayout(): SavedLayout {
	const definition = instantiateDefinition(blank());
	return {
		id: "layout-1",
		name: "Test",
		revision: 4,
		definition,
	};
}

function library(
	entries: SavedLayout[] = [],
	selection: LayoutLibrarySnapshot["published"]["selection"] = { kind: "classic" },
): LayoutLibrarySnapshot {
	return {
		sessionId: "session-1",
		storageRevision: 1,
		entries,
		published: { sessionId: "session-1", revision: 8, selection },
		storageStatus: { state: "ready", code: null, message: null, recoveryToken: null, backupPath: null },
	};
}

describe("Apply planning", () => {
	it("does nothing when Classic is already published", () => {
		expect(planApply(null, library())).toEqual({ kind: "unchanged" });
	});

	it("requires confirmation before publishing a saved custom layout", () => {
		const saved = savedLayout();
		const plan = planApply(openDraft(saved), library([saved]));

		expect(plan.kind).toBe("confirm");
		if (plan.kind === "confirm") {
			expect(plan.confirmation).toMatchObject({
				selection: { kind: "custom", id: saved.id, expectedRevision: saved.revision },
				expectedPublishedRevision: 8,
				expectedSavedRevision: saved.revision,
			});
		}
	});

	it("returns unchanged for the exact selected saved revision", () => {
		const saved = savedLayout();
		const current = library([saved], {
			kind: "custom",
			sourceId: saved.id,
			sourceRevision: saved.revision,
			sourceName: saved.name,
			root: structuredClone(saved.definition.root),
		});

		expect(planApply(openDraft(saved), current)).toEqual({ kind: "unchanged" });
	});

	it("publishes without confirmation when only published metadata differs", () => {
		const saved = savedLayout();
		const current = library([saved], {
			kind: "custom",
			sourceId: saved.id,
			sourceRevision: saved.revision - 1,
			sourceName: "Previous name",
			root: structuredClone(saved.definition.root),
		});

		expect(planApply(openDraft(saved), current).kind).toBe("publish");
	});

	it("rejects dirty and stale drafts with actionable errors", () => {
		const dirty = newDraft("blank");
		expect(() => planApply(dirty, library())).toThrow("Save or discard the current draft");

		const saved = savedLayout();
		const staleDraft = openDraft(saved);
		expect(() => planApply(staleDraft, library([{ ...saved, revision: saved.revision + 1 }]))).toThrow(
			"The saved layout is stale or was removed.",
		);
	});
});

describe("Apply confirmation revalidation", () => {
	it("accepts the snapshot captured by the confirmation", () => {
		const saved = savedLayout();
		const plan = planApply(openDraft(saved), library([saved]));
		if (plan.kind !== "confirm") throw new Error("Expected a confirmation plan.");

		expect(applyConfirmationStaleMessage(plan.confirmation, library([saved]))).toBeNull();
	});

	it("rejects changed published and saved revisions", () => {
		const saved = savedLayout();
		const plan = planApply(openDraft(saved), library([saved]));
		if (plan.kind !== "confirm") throw new Error("Expected a confirmation plan.");

		const confirmation = plan.confirmation;
		const wrongSession = library([saved]);
		wrongSession.sessionId = "other-session";
		expect(applyConfirmationStaleMessage(confirmation, wrongSession)).toContain("published layout changed");

		const publishedChanged = library([saved]);
		publishedChanged.published.revision++;
		expect(applyConfirmationStaleMessage(confirmation, publishedChanged)).toContain(
			"published layout changed",
		);

		expect(
			applyConfirmationStaleMessage(confirmation, library([{ ...saved, revision: saved.revision + 1 }])),
		).toContain("saved layout changed");
	});
});
