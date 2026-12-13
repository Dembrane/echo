import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Anchor, Stack, Text } from "@mantine/core";
import { I18nLink } from "@/components/common/i18nLink";
import type { DocumentSummaryT, TaskT } from "../../contract/contract.gen";
import { DpaHint } from "../../DpaHint";
import {
	documentStatusLabel,
	documentTitle,
	formatDate,
	taskStatusLabel,
	taskText,
} from "../../format";
import { PageSection, Rows } from "../PageSection";
import { KindIcon, kindOf, TaskLine } from "../TaskLine";

/**
 * The tasks a room member reads: those on the offer and the DPA, with where each stands,
 * the answer given, the name of a file sent and dembrane's review note. Nothing to
 * answer, upload, sign or send: those who run the account do that, so each task is
 * titled by what it is, not as a request (taskText "reads"). A file is its name only, as
 * no customer route serves a task's file.
 */
export function ReadOnlyTasks({
	tasks,
	documents,
}: {
	tasks: TaskT[];
	documents: DocumentSummaryT[];
}) {
	const { i18n } = useLingui();
	return (
		<PageSection
			title={
				<DpaHint>
					<span>
						<Trans>On the offer and the DPA</Trans>
					</span>
				</DpaHint>
			}
			count={tasks.length}
		>
			<div data-testid="room-tasks">
				<Text size="sm" py="sm">
					<Trans>
						These tasks are read-only. If you are a named signer, open the
						document to sign it.
					</Trans>{" "}
					<Anchor
						component={I18nLink}
						to="../documents"
						relative="path"
						size="sm"
						data-testid="room-documents"
					>
						<Trans>View documents</Trans>
					</Anchor>
				</Text>
				{tasks.length === 0 ? (
					<Text c="dimmed" py="sm">
						<Trans>Nothing here yet.</Trans>
					</Text>
				) : (
					<Rows>
						{tasks.map((task) => {
							const { title: description, body } = taskText(task, "reads");
							const answer = task.response_text;
							const note = task.review_note;
							const doc = documents.find((d) => d.id === task.document_id);
							const title =
								task.code === "who_signs" &&
								doc?.pending_dpa_id === null &&
								task.params?.dpa_same === undefined
									? t`Who signs the offer`
									: description;
							const when = formatDate(
								task.reviewed_at ?? task.submitted_at ?? task.due_on,
								i18n.locale,
							);
							return (
								<TaskLine
									key={task.id}
									testId="room-task"
									marker={<KindIcon kind={kindOf(task)} quiet />}
									title={title}
									fact={
										<Stack
											gap={4}
											component="span"
											style={{ minWidth: 0, overflowWrap: "anywhere" }}
										>
											<Text span display="block" size="sm" c="dimmed">
												{[
													doc &&
													task.status !== "done" &&
													(task.code === "who_signs" || task.kind === "sign") &&
													(doc.signing_state === "expired" ||
														doc.signing_state === "waiting")
														? documentStatusLabel(doc)
														: taskStatusLabel(task.status),
													doc ? documentTitle(doc) : null,
													when,
												]
													.filter(Boolean)
													.join(" · ")}
											</Text>
											{body && (
												<Text span display="block" size="sm">
													{body}
												</Text>
											)}
											{task.response_text && (
												<Text span display="block" size="sm">
													<Trans>Answer: {answer}</Trans>
												</Text>
											)}
											{task.response_file_name && (
												<Text span display="block" size="sm">
													<Trans>File:</Trans>{" "}
													<span>{task.response_file_name}</span>
												</Text>
											)}
											{task.review_note && (
												<Text span display="block" size="sm">
													<Trans>From dembrane: {note}</Trans>
												</Text>
											)}
										</Stack>
									}
								/>
							);
						})}
					</Rows>
				)}
			</div>
		</PageSection>
	);
}
