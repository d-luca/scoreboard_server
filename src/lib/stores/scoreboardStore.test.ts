import { expect, it, vi } from "vitest";
import type { Transport } from "../transport";
import { createScoreboardStore } from "./scoreboardStore";

it.each([false, true])("confirms scoreboard reset with timer running: %s", async (isTimerRunning) => {
	const transport = {
		status: "connected",
		getState: vi.fn(),
		dispatch: vi.fn().mockResolvedValue(undefined),
		subscribe: vi.fn(),
		onEvent: vi.fn(),
		getPublishedLayout: vi.fn(),
		subscribePublishedLayout: vi.fn(),
	} satisfies Transport;
	const confirmAction = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
	const store = createScoreboardStore(transport, confirmAction);
	store.setState(({ state }) => ({ state: { ...state, isTimerRunning } }));

	const pending = store.getState().reset();
	await store.getState().reset();
	await pending;
	expect(confirmAction).toHaveBeenCalledExactlyOnceWith(expect.any(String), "reset");
	expect(transport.dispatch).not.toHaveBeenCalled();

	await store.getState().dispatch({ action: "reset" });
	expect(confirmAction).toHaveBeenCalledTimes(2);
	expect(transport.dispatch).toHaveBeenCalledExactlyOnceWith({ action: "reset" });
});
