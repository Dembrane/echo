import { Trans } from "@lingui/react/macro";
import { Anchor, Button } from "@mantine/core";
import type { FactCheckState } from "../types";
import { CaptionText } from "./shared";

export function ClaimCheck({
	nodeId,
	factCheck,
	canFactCheck,
	onFactCheck,
	onCancelFactCheck,
}: {
	nodeId: string;
	factCheck: FactCheckState | undefined;
	canFactCheck: boolean;
	onFactCheck: (id: string, options?: { force?: boolean }) => void;
	onCancelFactCheck: (id: string) => void;
}) {
	const status = factCheck?.status ?? "idle";
	const sources =
		factCheck?.status === "done"
			? factCheck.sources.filter((source) => /^https?:\/\//i.test(source.url))
			: [];
	return (
		<>
			{status === "idle" && canFactCheck && (
				<Button size="compact-sm" fullWidth onClick={() => onFactCheck(nodeId)}>
					<Trans>Fact-check this claim</Trans>
				</Button>
			)}

			{status === "idle" && !canFactCheck && (
				<CaptionText>
					<Trans>This claim has not been fact-checked.</Trans>
				</CaptionText>
			)}

			{status === "processing" && (
				<div className="flex items-center justify-between gap-2 text-xs">
					<div className="flex items-center gap-2">
						<span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-primary" />
						<Trans>Checking…</Trans>
					</div>
					{canFactCheck && (
						<Button
							size="compact-xs"
							variant="subtle"
							color="gray"
							onClick={() => onCancelFactCheck(nodeId)}
						>
							<Trans>Cancel</Trans>
						</Button>
					)}
				</div>
			)}

			{factCheck?.status === "done" && (
				<div className="space-y-2">
					<p className="text-xs">{factCheck.justification}</p>
					{sources.length > 0 && (
						<p className="text-xs leading-relaxed">
							{sources.map((source, index) => (
								<span key={source.url}>
									<Anchor
										href={source.url}
										target="_blank"
										rel="noopener noreferrer"
										size="xs"
									>
										{source.title}
									</Anchor>
									{index < sources.length - 1 && ", "}
								</span>
							))}
						</p>
					)}
					{canFactCheck && (
						<Button
							size="compact-xs"
							variant="subtle"
							onClick={() => onFactCheck(nodeId, { force: true })}
						>
							<Trans>Re-check</Trans>
						</Button>
					)}
				</div>
			)}

			{factCheck?.status === "error" && (
				<div className="space-y-2">
					<p className="text-xs" style={{ color: "var(--map-error)" }}>
						{factCheck.message}
					</p>
					{canFactCheck && (
						<Button size="compact-xs" onClick={() => onFactCheck(nodeId)}>
							<Trans>Try again</Trans>
						</Button>
					)}
				</div>
			)}
		</>
	);
}
