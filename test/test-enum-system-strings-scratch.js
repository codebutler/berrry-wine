#!/usr/bin/env node
'use strict';

// EnumSystemLocalesA and EnumSystemCodePagesA hand their callback one string
// each ("00000409", "1252") through $system_string_enum_a, which copies it to
// a guest block. Both used to build that source string at WASM 0x2DA -- the
// digits of the dispatcher's 16-byte "KERNEL32.#NNNNN" ordinal-name buffer in
// STRING_CONSTANTS. "00000409" is nine bytes, so it ran four past the buffer
// onto the "<ord>" placeholder the dispatcher passes as the name of every COM
// method; after AOL Instant Messenger's MSVCRT enumerated locales, an
// unimplemented COM method crashed as "09". This checks the callback still
// gets the right strings and that neither call writes into STRING_CONSTANTS.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { REGIONS } = require('../lib/region-map.generated');
const { bootRenderHarness } = require('./render-helper');

const call = (name, n) => {
  const params = Array.from({ length: n }, (_, i) => `(param $a${i} i32)`).join(' ');
  const args = Array.from({ length: 5 }, (_, i) => i < n ? `(local.get $a${i})` : '(i32.const 0)').join(' ');
  return `(func (export "t_${name}") (param $esp i32) ${params}
    (i32.store offset=16 (global.get $reg_base) (local.get $esp))
    (call $handle_${name} ${args} (i32.const 0)))`;
};
const extraWat = String.raw`
  ${call('EnumSystemLocalesA', 2)}
  ${call('EnumSystemCodePagesA', 2)}
  (func (export "t_ret_thunk") (result i32) (global.get $font_enum_ret_thunk))
`;

(async () => {
  const { exports: e, memory } = await bootRenderHarness({ extraWat, fonts: 'none' });
  const exe = fs.readFileSync(path.join(__dirname, 'binaries', 'calc.exe'));
  new Uint8Array(memory.buffer).set(exe, e.get_staging());
  assert(e.load_pe(exe.length), 'fixture PE loads');

  const strings = REGIONS.STRING_CONSTANTS;
  const snapshot = () => Buffer.from(new Uint8Array(memory.buffer, strings.base, strings.size));
  const cstr = va => {
    let s = '';
    for (let i = 0; i < 64; i++) {
      const c = e.guest_read32(va + i) & 0xFF;
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  };

  const stackBase = e.guest_alloc(1024) >>> 0;
  const ESP = stackBase + 768;
  const RET = 0x00401234;
  const CALLBACK = 0x00405678;

  for (const [name, expected] of [['EnumSystemLocalesA', '00000409'], ['EnumSystemCodePagesA', '1252']]) {
    const before = snapshot();
    e.guest_write32(ESP, RET);
    e[`t_${name}`](ESP, CALLBACK, 1);
    assert.strictEqual(e.get_eip() >>> 0, CALLBACK, `${name} enters the callback`);
    const sp = e.get_esp() >>> 0;
    assert.strictEqual(e.guest_read32(sp) >>> 0, e.t_ret_thunk() >>> 0, `${name}: callback returns to the enum thunk`);
    assert.strictEqual(cstr(e.guest_read32(sp + 4) >>> 0), expected, `${name} passes "${expected}"`);
    assert(before.equals(snapshot()), `${name} leaves STRING_CONSTANTS untouched`);
  }
  const ord = Buffer.from(new Uint8Array(memory.buffer, strings.base + 0x1E0, 6)).toString('latin1');
  assert.strictEqual(ord, '<ord>\0', 'the COM-method placeholder name is intact');
  console.log('PASS  EnumSystemLocalesA/EnumSystemCodePagesA strings come from literals, STRING_CONSTANTS untouched');
})().catch(err => { console.error(err); process.exit(1); });
