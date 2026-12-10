import { Trans } from "@lingui/react/macro";
import { Skeleton, Stack, Tabs } from "@mantine/core";
import { lazy, Suspense, useCallback, useState } from "react";
import { AdminResponseFeedbackPanel } from "@/components/feedback/AdminResponseFeedbackPanel";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";

const AiCostsPanel = lazy(() =>
	import("@/routes/admin/AiCostsPanel").then((m) => ({
		default: m.AiCostsPanel,
	})),
);

export interface AnalyticsWorkflowViewProps {
	onOpenAccount?: (billingAccountId: string) => void;
}

export function AnalyticsWorkflowView({
	onOpenAccount,
}: AnalyticsWorkflowViewProps) {
	const [activeTab, setActiveTab] = useState<string>("feedback");
	const navigate = useI18nNavigate();

	const handleOpenAccount = useCallback(
		(billingAccountId: string) => {
			if (onOpenAccount) {
				onOpenAccount(billingAccountId);
				return;
			}
			navigate("/staff/subscriptions?view=ai-costs");
		},
		[navigate, onOpenAccount],
	);

	return (
		<Stack gap="md" data-testid="analytics-workflow-view">
			<Tabs
				value={activeTab}
				onChange={(val) => setActiveTab(val ?? "feedback")}
				keepMounted={false}
			>
				<Tabs.List style={{ flexWrap: "wrap" }}>
					<Tabs.Tab value="feedback">
						<Trans>Response feedback</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="ai-costs">
						<Trans>AI costs & usage</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="automations">
						<Trans>Automations</Trans>
					</Tabs.Tab>
				</Tabs.List>

				<Tabs.Panel value="feedback" pt="md">
					<AdminResponseFeedbackPanel />
				</Tabs.Panel>

				<Tabs.Panel value="ai-costs" pt="md">
					<Suspense fallback={<Skeleton h={240} />}>
						<AiCostsPanel onOpenAccount={handleOpenAccount} />
					</Suspense>
				</Tabs.Panel>
				<Tabs.Panel value="automations" pt="md">
					<WorkflowAutomationsSection domain="analytics" />
				</Tabs.Panel>
			</Tabs>
		</Stack>
	);
}
