#!/usr/bin/env node
'use strict';

// A modal loop delivers WM_PAINT to every dirty window of its thread, as
// DispatchMessage would. MessageBox (and the emulated property sheet) wait in
// the modal pump, which used to take the next dirty window's paint bit and
// paint it only when the window procedure was an emulator-native one; a guest
// procedure's paint was dropped, so the window stayed blank behind and after
// the dialog. AOL Instant Messenger's buddy-list controls stayed blank that
// way behind its New User Wizard.
//
// The fixture invalidates a guest-procedure child, then opens MessageBox. The
// child's WM_PAINT handler closes the box, so before the fix the box never
// closes and the run stalls; after it, the program reports the paint it got
// while the box was up.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
typedef struct { U style; P proc; int cls, wnd; P inst, icon, cursor, brush; const char* menu; const char* name; } WC;
typedef struct { P hwnd; U msg; U w; L l; U time; int x, y; } MSG;
typedef struct { P hdc; int erase; int l, t, r, b; int restore, update; unsigned char reserved[32]; } PS;
P API GetModuleHandleA(const char*); unsigned short API RegisterClassA(const WC*);
P API CreateWindowExA(U,const char*,const char*,U,int,int,int,int,P,P,P,P);
L API DefWindowProcA(P,U,U,L); int API InvalidateRect(P,const void*,int);
int API MessageBoxA(P,const char*,const char*,U); P API FindWindowA(const char*,const char*);
int API PostMessageA(P,U,U,L); int API PeekMessageA(MSG*,P,U,U,U); L API DispatchMessageA(const MSG*);
P API BeginPaint(P,PS*); int API EndPaint(P,const PS*); int API SetWindowTextA(P,const char*);
void API ExitProcess(U);
static int paints, paintsWhileModal = -1;
static L __stdcall kid(P h, U m, U w, L l) {
  if (m == 0x000F) {
    PS ps; BeginPaint(h, &ps); EndPaint(h, &ps); ++paints;
    if (paintsWhileModal < 0) {
      P box = FindWindowA(0, "modal");
      if (box) { paintsWhileModal = paints; PostMessageA(box, 0x0111, 1, 0); }
    }
    return 0;
  }
  return DefWindowProcA(h, m, w, l);
}
static L __stdcall top(P h, U m, U w, L l) { return DefWindowProcA(h, m, w, l); }
void start(void) {
  P inst = GetModuleHandleA(0); MSG msg;
  WC wc = {0, kid, 0, 0, inst, 0, 0, (P)6, 0, "Kid"}; RegisterClassA(&wc);
  wc.proc = top; wc.name = "Top"; RegisterClassA(&wc);
  P frame = CreateWindowExA(0, "Top", "frame", 0x10cf0000, 10, 10, 400, 300, 0, 0, inst, 0);
  while (PeekMessageA(&msg, 0, 0, 0, 1)) DispatchMessageA(&msg);
  P child = CreateWindowExA(0, "Kid", "", 0x50000000, 10, 10, 60, 40, frame, (P)7, inst, 0);
  InvalidateRect(child, 0, 1);
  MessageBoxA(frame, "text", "modal", 0);
  char s[] = "modal=? after=?";
  s[6] = paintsWhileModal < 0 ? '-' : '0' + (paintsWhileModal > 9 ? 9 : paintsWhileModal);
  while (PeekMessageA(&msg, 0, 0, 0, 1)) DispatchMessageA(&msg);
  s[14] = '0' + (paints > 9 ? 9 : paints);
  SetWindowTextA(frame, s);
  ExitProcess(paintsWhileModal > 0 ? 0 : 1);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'ExitProcess@4'],
    user32: ['RegisterClassA@4', 'CreateWindowExA@48', 'DefWindowProcA@16', 'InvalidateRect@12',
      'MessageBoxA@16', 'FindWindowA@8', 'PostMessageA@16', 'PeekMessageA@20', 'DispatchMessageA@4',
      'BeginPaint@8', 'EndPaint@8', 'SetWindowTextA@8'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-Wno-missing-braces', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'modal-paint.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib']);
  return path.join(dir, 'modal-paint.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modal-pump-paint-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=40000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const title = /\[SetWindowText\] "(modal=[^"]*)"/.exec(out);
  assert(title, 'the program finished: the child painted while MessageBox was up and closed it\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|MessageBox/.test(l)).join('\n'));
  assert.match(title[1], /^modal=[1-9] after=[1-9]$/, `paints reported: ${title[1]}`);
  console.log(`PASS  the modal pump delivers WM_PAINT to a guest window procedure (${title[1]})`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
