#!/usr/bin/env node
'use strict';

// A typed character reaches a control of a system modal dialog even when the
// application never calls TranslateMessage.
//
// The host hands every typed character over as its own WM_CHAR, and
// $input_route_to_owner discards it for a thread that does not translate:
// on Win98, WM_CHAR exists only because TranslateMessage posted it. A dialog's
// controls were already exempt (IsDialogMessage translates for them), but only
// dialogs the guest created have a dialog record. GetOpenFileName's dialog
// and MessageBox are WAT-native, pumped by $modal_pump_step, whose loop is
// USER's own and translates whatever the application does. Winamp 2.91 never
// translates, so every character typed into its Open dialog's File name field
// was dropped while WM_KEYDOWN/WM_KEYUP arrived.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { bootRenderHarness } = require('./render-helper');

const ROOT = path.join(__dirname, '..');
const TID = 1;
const DLG_HWND = 0x10002;   // the dialog (top-level)
const EDIT_HWND = 0x10003;  // its File name EDIT (WS_CHILD)
const OTHER_HWND = 0x10004; // a top-level window outside the dialog
const WNDPROC_GUEST = 0x00401000;
const WNDPROC_NATIVE = 0xFFFF0002;
const WS_CHILD = 0x40000000;
const WM_CHAR = 0x0102;
const WM_KEYDOWN = 0x0100;

const extraWat = String.raw`
  (func (export "test_set_tid") (param $tid i32)
    (global.set $current_thread_id (local.get $tid)))
  (func (export "test_add_window") (param $hwnd i32) (param $proc i32) (param $style i32)
    (call $wnd_table_set (local.get $hwnd) (local.get $proc))
    (drop (call $wnd_set_style (local.get $hwnd) (local.get $style))))
  (func (export "test_set_proc") (param $hwnd i32) (param $proc i32)
    (call $wnd_table_set (local.get $hwnd) (local.get $proc)))
  (func (export "test_set_parent") (param $hwnd i32) (param $parent i32)
    (call $wnd_set_parent (local.get $hwnd) (local.get $parent)))
  (func (export "test_set_state") (param $modal i32) (param $translates i32) (param $hwnd i32)
    (global.set $modal_dlg_hwnd (local.get $modal))
    (global.set $thread_translates (local.get $translates))
    (global.set $main_hwnd (local.get $hwnd))
    (global.set $focus_hwnd (local.get $hwnd))
    (global.set $pending_input_hwnd (local.get $hwnd))
    (global.set $pending_input_lparam (i32.const 1))
    (global.set $pending_input_packed (i32.const 0)))
  (func (export "test_route") (param $packed i32) (result i32)
    (call $input_route_to_owner (local.get $packed)))
`;

(async () => {
  const harness = await bootRenderHarness({
    extraWat,
    fonts: 'none',
    extraHostOverrides: { foreground_window: () => DLG_HWND },
  });
  const { exports: e, memory } = harness;
  const fixture = fs.readFileSync(path.join(ROOT, 'test', 'binaries', 'calc.exe'));
  new Uint8Array(memory.buffer).set(fixture, e.get_staging());
  assert(e.load_pe(fixture.length), 'fixture PE initializes the guest heap');

  e.test_set_tid(TID);
  e.test_add_window(DLG_HWND, WNDPROC_NATIVE, 0x90C80080);
  e.test_add_window(EDIT_HWND, WNDPROC_NATIVE, WS_CHILD | 0x10000000);
  e.test_set_parent(EDIT_HWND, DLG_HWND);
  e.test_add_window(OTHER_HWND, WNDPROC_GUEST, 0x10CF0000);
  const ch = (((0x61) << 16) | WM_CHAR) >>> 0;
  const key = (((0x41) << 16) | WM_KEYDOWN) >>> 0;

  // 1. A system modal dialog's control keeps WM_CHAR in a non-translating thread.
  e.test_set_state(DLG_HWND, 0, EDIT_HWND);
  assert.strictEqual(e.test_route(ch) >>> 0, ch, 'WM_CHAR to a system modal control is kept');

  // 2. With no modal dialog running, the non-translating thread drops it (Win98).
  e.test_set_state(0, 0, EDIT_HWND);
  assert.strictEqual(e.test_route(ch) >>> 0, 0, 'no modal: a non-translating thread gets no WM_CHAR');

  // 3. A window outside the running system modal still gets none.
  e.test_set_state(DLG_HWND, 0, OTHER_HWND);
  assert.strictEqual(e.test_route(ch) >>> 0, 0, 'outside the modal: no WM_CHAR');

  // 4. A modal whose procedure is the guest's is not a system dialog: its
  //    controls are exempt only through IsDialogMessage's dialog record.
  e.test_set_proc(DLG_HWND, WNDPROC_GUEST);
  e.test_set_state(DLG_HWND, 0, EDIT_HWND);
  assert.strictEqual(e.test_route(ch) >>> 0, 0, 'a guest-procedure modal is not a system dialog');
  e.test_set_proc(DLG_HWND, WNDPROC_NATIVE);

  // 5. A translating thread keeps WM_CHAR anywhere, and keys are never dropped.
  e.test_set_state(0, 1, OTHER_HWND);
  assert.strictEqual(e.test_route(ch) >>> 0, ch, 'a translating thread keeps WM_CHAR');
  e.test_set_state(0, 0, OTHER_HWND);
  assert.strictEqual(e.test_route(key) >>> 0, key, 'WM_KEYDOWN is unaffected');

  console.log('PASS input routing: a system modal dialog translates for its controls');
})().catch(err => {
  console.error(err && err.stack || err);
  process.exit(1);
});
