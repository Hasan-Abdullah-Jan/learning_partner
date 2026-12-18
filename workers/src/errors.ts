/**
 * A failure the learner can act on (wrong file type, scanned PDF, too many pages).
 * Not retried; the message is shown on the source card as written.
 */
export class PermanentJobError extends Error {
  constructor(learnerMessage: string) {
    super(learnerMessage);
    this.name = "PermanentJobError";
  }
}
