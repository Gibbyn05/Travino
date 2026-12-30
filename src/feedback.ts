export type FeedbackType = 'problem' | 'feature';

export type FeedbackDraft = {
  type: FeedbackType;
  title: string;
  description: string;
};

export function prepareFeedbackDraft(type: FeedbackType, title: string, description: string): { draft?: FeedbackDraft; error?: string } {
  const normalizedTitle = title.trim();
  const normalizedDescription = description.trim();
  if (!normalizedTitle || !normalizedDescription) return { error: 'Please enter a title and description before sending.' };
  if (normalizedTitle.length > 120) return { error: 'The title is too long.' };
  if (normalizedDescription.length > 2000) return { error: 'The description is too long.' };
  return { draft: { type, title: normalizedTitle, description: normalizedDescription } };
}

export function reuseFeedbackSubmissionId(currentId: string | null, currentDraftKey: string, nextDraftKey: string) {
  return currentId && currentDraftKey === nextDraftKey ? currentId : null;
}
