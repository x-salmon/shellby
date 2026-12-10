'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionEnv, TODO_TOOLS_ENV } = require('../src/main/session/args');

test('turns on Claude\'s to-do tools so the Plan beside the chat can fill', () => {
  assert.equal(sessionEnv({})[TODO_TOOLS_ENV], '1');
});

test('leaves the to-do tools alone when this PC already sets them, even off', () => {
  assert.equal(TODO_TOOLS_ENV in sessionEnv({ [TODO_TOOLS_ENV]: '0' }), false);
  assert.equal(TODO_TOOLS_ENV in sessionEnv({ [TODO_TOOLS_ENV]: '' }), false);
});

test('marks the crab\'s tools as served here only when they are', () => {
  assert.equal(sessionEnv({}, { crabTools: true }).SHELLBY_CRAB_TOOLS, '1');
  assert.equal('SHELLBY_CRAB_TOOLS' in sessionEnv({}), false);
});
