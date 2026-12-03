const test = require('node:test');
const assert = require('node:assert/strict');
const { belowFloor, summarize } = require('../scripts/coverage');

test('summarize adds up the lines of every file in the report', () => {
  const lcov = 'SF:a.js\nLF:10\nLH:5\nend_of_record\nSF:b.js\nLF:30\nLH:30\nend_of_record\n';
  assert.deepEqual(summarize(lcov), { found: 40, hit: 35, percent: 87.5 });
});

test('summarize reads branch and function counts as neither', () => {
  assert.deepEqual(summarize('BRF:9\nBRH:9\nFNF:4\nFNH:4\n'), { found: 0, hit: 0, percent: 0 });
});

test('an empty report is 0%, not a crash', () => {
  assert.equal(summarize('').percent, 0);
  assert.equal(summarize(null).percent, 0);
});

test("the reporter keeps the dots and adds Node's coverage warnings after them, and nothing else", async () => {
  const { withCoverageWarnings } = require('../scripts/lib/coverage-warnings');
  async function* events() {
    yield { type: 'test:pass', data: { name: 'a test' } };
    yield { type: 'test:diagnostic', data: { message: 'tests 7389' } };
    yield { type: 'test:diagnostic', data: { message: 'Warning: Could not report code coverage. SyntaxError: Unexpected end of JSON input' } };
    yield { type: 'test:diagnostic', data: {} };
  }
  async function* dots(source) { for await (const e of source) yield e.type === 'test:pass' ? '.' : ''; }
  const out = [];
  for await (const chunk of withCoverageWarnings(dots)(events())) out.push(chunk);
  assert.equal(out.join(''), '.\nWarning: Could not report code coverage. SyntaxError: Unexpected end of JSON input\n');
});

test('the floor forgives a small wobble and nothing more', () => {
  assert.equal(belowFloor(70, 70), false);
  assert.equal(belowFloor(69.6, 70), false);
  assert.equal(belowFloor(69, 70), true);
});
