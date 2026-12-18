/** Banner copy when a multi-report subset action stops after a failure. */
export function subsetPartialFailureMessage(
  changed: number,
  total: number,
  shortId: string,
  message: string,
): string {
  return `Changed ${changed} of ${total} reports. Failed on ${shortId}: ${message}. The rest were not changed.`;
}
