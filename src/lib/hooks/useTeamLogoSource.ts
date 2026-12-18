import { useEffect, useState } from "react";
import { teamLogoSource } from "../teamLogos";

export function useTeamLogoSource(id: string | null): string | null {
	const [source, setSource] = useState<{ id: string; url: string } | null>(null);
	useEffect(() => {
		if (!id) return;
		let active = true;
		void teamLogoSource(id).then(
			(url) => {
				if (active) setSource({ id, url });
			},
			(error: unknown) => {
				console.error(`Could not load team logo ${id}.`, error);
			},
		);
		return () => {
			active = false;
		};
	}, [id]);
	return source?.id === id ? source.url : null;
}
