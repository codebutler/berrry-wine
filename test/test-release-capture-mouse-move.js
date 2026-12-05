#!/usr/bin/env node
'use strict';

// Releasing the mouse capture makes USER queue a mouse move for the window
// under the cursor (Wine's ReleaseCapture sends a zero-distance mouse input).
// BUTTON releases its capture on button-up, so a click on a push button is
// always followed by one more message. PuTTY's configuration dialog depends on
// it: its own GetMessage loop reads an "end" flag before dispatching each
// message, Cancel sets the flag from BN_CLICKED, and the loop ends on the
// message after that one. With no such message the loop waited forever and
// Cancel did nothing.
//
// The fixture runs a dialog through that same loop and clicks its button; the
// loop must end. Then, with the cursor still over the dialog, it calls
// SetCapture and ReleaseCapture and checks that a WM_MOUSEMOVE is queued.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L; typedef unsigned short W;
#define API __declspec(dllimport) __stdcall
typedef struct { P hwnd; U msg; U w; L l; U time; int x, y; } MSG;
P API GetModuleHandleA(const char*); void API ExitProcess(U);
P API CreateDialogIndirectParamA(P,const void*,P,P,L);
int API GetMessageA(MSG*,P,U,U); int API PeekMessageA(MSG*,P,U,U,U);
int API IsDialogMessageA(P,MSG*); L API DispatchMessageA(const MSG*);
P API SetCapture(P); int API ReleaseCapture(void);
int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void);

static int ended;
static int __stdcall proc(P h, U m, U w, L l) {
  if (m == 0x0111 && (w & 0xFFFF) == 2) ended = 1;   /* IDCANCEL */
  return m == 0x0110;
}
static W tmpl[64];
static void build(void) {
  int n = 0, i; const char* text = "Cancel";
  tmpl[n++] = 0; tmpl[n++] = 0x10C8;   /* WS_POPUP|WS_VISIBLE|WS_CAPTION */
  tmpl[n++] = 0; tmpl[n++] = 0;
  tmpl[n++] = 1;
  tmpl[n++] = 0; tmpl[n++] = 0; tmpl[n++] = 120; tmpl[n++] = 60;
  tmpl[n++] = 0; tmpl[n++] = 0; tmpl[n++] = 0;
  if (n & 1) tmpl[n++] = 0;
  tmpl[n++] = 0; tmpl[n++] = 0x5001;   /* WS_CHILD|WS_VISIBLE|WS_TABSTOP, BS_PUSHBUTTON */
  tmpl[n++] = 0; tmpl[n++] = 0;
  tmpl[n++] = 10; tmpl[n++] = 10; tmpl[n++] = 50; tmpl[n++] = 14;
  tmpl[n++] = 2;
  tmpl[n++] = 0xFFFF; tmpl[n++] = 0x0080;   /* BUTTON */
  for (i = 0; text[i]; i++) tmpl[n++] = (W)text[i];
  tmpl[n++] = 0;
  tmpl[n++] = 0;
}
void start(void) {
  P dlg; MSG msg; int flags, gm, moves = 0;
  build();
  dlg = CreateDialogIndirectParamA(GetModuleHandleA(0), tmpl, 0, (P)proc, 0);
  /* PuTTY's SaneDialogBox loop. */
  while ((gm = GetMessageA(&msg, 0, 0, 0)) > 0) {
    flags = ended;
    if (!flags && !IsDialogMessageA(dlg, &msg)) DispatchMessageA(&msg);
    if (flags) break;
  }
  while (PeekMessageA(&msg, 0, 0, 0, 1)) {}
  SetCapture(dlg);
  ReleaseCapture();
  while (PeekMessageA(&msg, 0, 0, 0, 1)) if (msg.msg == 0x0200) moves++;
  SetWindowTextA(GetDesktopWindow(), moves ? "ended move" : "ended nomove");
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'ExitProcess@4'],
    user32: ['CreateDialogIndirectParamA@20', 'GetMessageA@16', 'PeekMessageA@20',
      'IsDialogMessageA@8', 'DispatchMessageA@4', 'SetCapture@4', 'ReleaseCapture@0',
      'SetWindowTextA@8', 'GetDesktopWindow@0'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'release-capture.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib']);
  return path.join(dir, 'release-capture.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-capture-mouse-move-'));
try {
  const exe = buildFixture(dir);
  // The dialog sits at the screen origin; its button (10,10) 50x14 dialog
  // units is about (18,38)-(93,61) on screen. Click its middle.
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=3000', '--stuck-after=0',
      '--input=200:click:55:50'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"(ended (?:move|nomove))"/.exec(out);
  assert(line, 'clicking the button ends the dialog\'s message loop\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error|\[input\]/.test(l)).join('\n'));
  assert.equal(line[1], 'ended move', 'ReleaseCapture queues a mouse move');
  console.log('PASS  releasing the capture queues a mouse move (button click, ReleaseCapture)');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
