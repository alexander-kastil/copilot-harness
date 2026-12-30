import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCopilotCommand, mentionText, nextTerminalName, resolveTerminalLocation } from '../../src/shared/terminal-helpers';

test('resolveTerminalLocation opens beside open files in editor mode when openToSide is on', () => {
  assert.equal(resolveTerminalLocation('editor', true, true), 'beside');
  assert.equal(resolveTerminalLocation('editor', true, false), 'editor');
  assert.equal(resolveTerminalLocation('editor', false, true), 'editor');
  assert.equal(resolveTerminalLocation('editor', false, false), 'editor');
});

test('resolveTerminalLocation honors panel mode regardless of open editors', () => {
  assert.equal(resolveTerminalLocation('panel', true, true), 'panel');
  assert.equal(resolveTerminalLocation('panel', false, false), 'panel');
});

test('buildCopilotCommand defaults to copilot and appends configured and trailing args', () => {
  assert.equal(buildCopilotCommand('', ''), 'copilot');
  assert.equal(buildCopilotCommand('copilot', '--model gpt-5'), 'copilot --model gpt-5');
  assert.equal(buildCopilotCommand('copilot', '--allow-all-tools', '--resume=abc'), 'copilot --allow-all-tools --resume=abc');
  assert.equal(buildCopilotCommand('  C:\\tools\\copilot.cmd  ', ' --autopilot '), 'C:\\tools\\copilot.cmd --autopilot');
});

test('nextTerminalName numbers collisions sequentially starting at (2)', () => {
  assert.equal(nextTerminalName('Copilot', []), 'Copilot');
  assert.equal(nextTerminalName('Copilot', ['Claude', 'agy']), 'Copilot');
  assert.equal(nextTerminalName('Copilot', ['Copilot']), 'Copilot (2)');
  assert.equal(nextTerminalName('Copilot', ['Copilot', 'Copilot (2)']), 'Copilot (3)');
  assert.equal(nextTerminalName('Copilot', ['Copilot', 'Copilot (3)']), 'Copilot (2)');
});

test('mentionText formats each path as an @ mention, quoting paths with spaces and ending in a space', () => {
  assert.equal(mentionText(['D:\\repo\\src\\index.ts']), '@D:\\repo\\src\\index.ts ');
  assert.equal(mentionText(['D:\\my repo\\a.ts', 'D:\\repo\\b.ts']), '@"D:\\my repo\\a.ts" @D:\\repo\\b.ts ');
});
