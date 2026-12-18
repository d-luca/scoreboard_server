import { invoke, isTauri } from "@tauri-apps/api/core";

const sources = new Map<string, Promise<string>>();

export function teamLogoSource(id: string): Promise<string> {
	let source = sources.get(id);
	if (!source) {
		source = isTauri()
			? invoke<string>("team_logo_data", { id })
			: Promise.resolve(`/api/team-logos/${encodeURIComponent(id)}`);
		sources.set(id, source);
		source.catch(() => sources.delete(id));
	}
	return source;
}
