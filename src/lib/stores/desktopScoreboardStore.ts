import { confirm } from "@tauri-apps/plugin-dialog";
import { createScoreboardStore } from "./scoreboardStore";
import { tauriTransport } from "../tauriTransport";

const confirmationLabels = {
	reset: { title: "Reset scoreboard?", okLabel: "Reset scoreboard" },
	"timer-stop": { title: "Reset timer?", okLabel: "Reset timer" },
	"timer-loadout": { title: "Load timer preset?", okLabel: "Load preset" },
};

/** Desktop singleton. Browser entries import only the transport-agnostic factory. */
export const useScoreboardStore = createScoreboardStore(tauriTransport, (message, action) =>
	confirm(message, {
		...confirmationLabels[action],
		kind: "warning",
		cancelLabel: "Cancel",
	}),
);
