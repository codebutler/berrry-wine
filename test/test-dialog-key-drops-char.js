#!/usr/bin/env node
'use strict';

// A keystroke a dialog consumed has no character.
//
// On Windows the dialog's loop (IsDialogMessage, or USER's own modal loop
// for a common dialog) takes the WM_KEYDOWN of Enter, Esc, Tab or an arrow,
// and TranslateMessage is never called on it, so no WM_CHAR exists. The host
// queues each typed character as its own WM_CHAR right behind the key, so the
// engine drops it ($host_check_input_hw). Without this the Enter that closed
// Notepad's Save As dialog typed a line break into Notepad's edit.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { bootRenderHarness } = require('./render-helper');

const ROOT = path.join(__dirname, '..');
const pack = (msg, wp) => (((wp & 0xFFFF) << 16) | msg) >>> 0;
const KEYDOWN = 0x0100, KEYUP = 0x0101, CHAR = 0x0102, SYSKEYDOWN = 0x0104, SYSCHAR = 0x0106;

const extraWat = String.raw`
  (func (export "test_poll") (result i32) (call $host_check_input_hw))
  (func (export "test_dialog_key_consumed") (call $dialog_key_consumed))
`;

(async () => {
  const queue = [];
  const harness = await bootRenderHarness({
    extraWat,
    fonts: 'none',
    extraHostOverrides: { check_input: () => (queue.length ? queue.shift() : 0) },
  });
  const { exports: e, memory } = harness;
  const fixture = fs.readFileSync(path.join(ROOT, 'test', 'binaries', 'calc.exe'));
  new Uint8Array(memory.buffer).set(fixture, e.get_staging());
  assert(e.load_pe(fixture.length), 'fixture PE initializes the guest heap');
  const poll = () => e.test_poll() >>> 0;

  // 1. Enter consumed by the dialog: its character is dropped, the key up stays.
  queue.push(pack(KEYDOWN, 0x0D), pack(CHAR, 13), pack(KEYUP, 0x0D));
  assert.strictEqual(poll(), pack(KEYDOWN, 0x0D));
  e.test_dialog_key_consumed();
  assert.strictEqual(poll(), pack(KEYUP, 0x0D), 'the consumed Enter has no WM_CHAR');
  assert.strictEqual(poll(), 0);

  // 2. Tab has no host character. The next key's character is not eaten.
  queue.push(pack(KEYDOWN, 0x09), pack(KEYUP, 0x09), pack(KEYDOWN, 0x41), pack(CHAR, 0x61));
  assert.strictEqual(poll(), pack(KEYDOWN, 0x09));
  e.test_dialog_key_consumed();
  assert.strictEqual(poll(), pack(KEYUP, 0x09));
  assert.strictEqual(poll(), pack(KEYDOWN, 0x41), 'a new key down clears the debt');
  assert.strictEqual(poll(), pack(CHAR, 0x61), 'and its character arrives');

  // 3. A key the dialog did not consume keeps its character.
  queue.push(pack(KEYDOWN, 0x0D), pack(CHAR, 13));
  assert.strictEqual(poll(), pack(KEYDOWN, 0x0D));
  assert.strictEqual(poll(), pack(CHAR, 13), 'Enter in an edit types a line break');

  // 4. WM_SYSCHAR of a consumed system key is dropped the same way.
  queue.push(pack(SYSKEYDOWN, 0x0D), pack(SYSCHAR, 13));
  assert.strictEqual(poll(), pack(SYSKEYDOWN, 0x0D));
  e.test_dialog_key_consumed();
  assert.strictEqual(poll(), 0, 'the consumed key\'s WM_SYSCHAR is dropped');

  console.log('PASS input: a keystroke a dialog consumed has no WM_CHAR');
})().catch(err => {
  console.error(err && err.stack || err);
  process.exit(1);
});
