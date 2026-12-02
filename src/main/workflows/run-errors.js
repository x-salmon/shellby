// How a step tells the engine (engine.js) the run should end: StopRun for a
// Stop step or an answer that ends it, StepFailed for a plain failure, and the
// AbortError a stopped run throws.
class StopRun extends Error {
  constructor(status, message) {
    super(message || '');
    this.status = status;
    this.recorded = false;
    /** @type {string | null} */
    this.choice = null; // an ask step's answer, when that's what stopped it
  }
}
class StepFailed extends Error {}

const isAbort = e => e?.name === 'AbortError';
const abortError = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });

module.exports = { StopRun, StepFailed, isAbort, abortError };
