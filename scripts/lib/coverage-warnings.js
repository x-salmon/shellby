// A node:test reporter: Node's dots, then the test runner's own warnings about
// coverage. When Node can't build the coverage summary (a coverage file it
// can't read, say), it doesn't throw: it sends "Warning: Could not report code
// coverage. <why>" as a diagnostic, sets exit code 1 and leaves the lcov report
// empty. The dot reporter drops diagnostics, so the run ended red with nothing
// to say why (CI, 2026-12-03). One reporter for both, since a third reporter
// trips Node's MaxListeners warning on every run.
'use strict';
const { dot } = require('node:test/reporters');

const COVERAGE_WARNING = /code coverage/i;

/**
 * The reporter around any dot reporter. Node calls a reporter with a second
 * argument of its own ({ signal }), so the dots can't be a default parameter.
 * @param {(source: AsyncIterable<any>) => AsyncIterable<string>} dots
 */
const withCoverageWarnings = dots => async function* dotsAndCoverageWarnings(/** @type {AsyncIterable<{ type: string, data?: { message?: unknown } }>} */ source) {
  const warnings = [];
  async function* watched() {
    for await (const event of source) {
      if (event.type === 'test:diagnostic') {
        const message = String(event.data?.message ?? '');
        if (COVERAGE_WARNING.test(message)) warnings.push(message);
      }
      yield event;
    }
  }
  yield* dots(watched());
  for (const message of warnings) yield `\n${message}\n`;
};

module.exports = withCoverageWarnings(dot);
module.exports.withCoverageWarnings = withCoverageWarnings;
