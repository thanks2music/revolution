/**
 * The pipeline YAML each service loads (`templates/collabo-cafe/pipeline/<pipelineId>.yaml`) and the prompt it reads
 * from it (`prompts.<promptKey>`).
 *
 * `endedNoteKey` is the prompt a service appends, with `{{period}}` filled, when the event had ended by the time the
 * article was written. Every run can hit an ended event, so the validator requires it too.
 *
 * The services and the templates validator (`lib/templates-validation/`) both read this table, so a template that
 * lacks a prompt a service needs fails validation instead of sending "undefined" to the model.
 */
export const PIPELINE_PROMPTS = {
  selection: { pipelineId: '1-selection', promptKey: 'selection' },
  extraction: { pipelineId: '2-extraction', promptKey: 'extraction' },
  subpageExtraction: { pipelineId: '2.5-subpage-extraction', promptKey: 'extract_subpages' },
  title: { pipelineId: '3-title', promptKey: 'generate_title', endedNoteKey: 'ended_event_note' },
  content: { pipelineId: '4-content', promptKey: 'generate_content', endedNoteKey: 'ended_event_note' },
  articlePoints: { pipelineId: '4.5-article-points', promptKey: 'write_features', endedNoteKey: 'ended_event_note' },
  excerpt: { pipelineId: '6-meta-description', promptKey: 'write_excerpt', endedNoteKey: 'ended_event_note' },
} as const;

/** The placeholder an ended-event note takes (the period of the event) */
export const ENDED_NOTE_PERIOD = '{{period}}';

/**
 * The ended-event note of a pipeline with the period filled in, or null when the event has not ended
 * (`endedPeriod` empty). Only `{{period}}` is replaced: the note is appended to a prompt whose other `{{…}}` stay
 * as written.
 *
 * @throws when the event has ended and the pipeline has no note (the Templates need `pnpm sync:templates`)
 */
export function endedEventNote(
  prompts: Record<string, string> | undefined,
  pipelineId: string,
  endedPeriod: string | null | undefined
): string | null {
  if (!endedPeriod) return null;
  const note = prompts?.ended_event_note;
  if (typeof note !== 'string' || note.trim() === '') {
    throw new Error(`${pipelineId}.yaml に prompts.ended_event_note がありません。pnpm sync:templates で Templates を同期してください`);
  }
  return note.split(ENDED_NOTE_PERIOD).join(endedPeriod);
}

/** `prompt` with the ended-event note appended at the very end (keeps the cached prefix), or `prompt` unchanged */
export function withEndedEventNote(prompt: string, note: string | null): string {
  return note === null ? prompt : `${prompt.trimEnd()}\n${note}`;
}
