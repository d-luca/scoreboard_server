import type { JSX } from "react";
import { useTeamLogoSource } from "../lib/hooks/useTeamLogoSource";

export function TeamLogoImage({
	id,
	alt,
	className,
}: {
	id: string | null;
	alt: string;
	className?: string;
}): JSX.Element {
	const source = useTeamLogoSource(id);
	return id && source ? (
		<img
			src={source}
			alt={alt}
			className={className}
			onError={() => console.error(`Could not display team logo ${id}.`)}
		/>
	) : (
		<div className={className} aria-label={alt || "No logo"} />
	);
}
