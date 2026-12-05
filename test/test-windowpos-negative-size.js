#!/usr/bin/env node
'use strict';

// A negative width or height given to MoveWindow or SetWindowPos is zero to
// USER (Wine's fixup_flags clamps it before WM_WINDOWPOSCHANGING). The
// emulator kept it as an unsigned 16-bit size, so -2 made a 65534-pixel
// window: AOL Instant Messenger lays out a hidden tab page at width -2 when
// its buddy list is created again, and that page's tree then covered the
// visible one.
//
// The fixture moves a child to -2 x -3 with MoveWindow and to -4 x -5 with
// SetWindowPos and reports the window and client sizes it reads back.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
typedef struct { U style; P proc; int cls, wnd; P inst, icon, cursor, brush; const char* menu; const char* name; } WC;
typedef struct { L l, t, r, b; } R;
P API GetModuleHandleA(const char*); void API ExitProcess(U);
unsigned short API RegisterClassA(const WC*);
P API CreateWindowExA(U,const char*,const char*,U,int,int,int,int,P,P,P,P);
L API DefWindowProcA(P,U,U,L); int API MoveWindow(P,int,int,int,int,int); int API SetWindowPos(P,P,int,int,int,int,U);
int API GetWindowRect(P,R*); int API GetClientRect(P,R*); int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void);
static L __stdcall proc(P h, U m, U w, L l) { return DefWindowProcA(h, m, w, l); }
static char* num(char* p, int v) { char b[12]; int n = 0; if (v < 0) { *p++ = '-'; v = -v; } do { b[n++] = (char)('0' + v % 10); v /= 10; } while (v); while (n) *p++ = b[--n]; return p; }
void start(void) {
  P inst = GetModuleHandleA(0), top, kid; R r, c; char s[80]; char* p = s;
  WC wc = {0, proc, 0, 0, inst, 0, 0, (P)6, 0, "N"}; RegisterClassA(&wc);
  top = CreateWindowExA(0, "N", "t", 0x10cf0000, 0, 0, 300, 200, 0, 0, inst, 0);
  kid = CreateWindowExA(0, "N", "", 0x50000000, 10, 10, 50, 50, top, (P)1, inst, 0);
  MoveWindow(kid, 5, 6, -2, -3, 1);
  GetWindowRect(kid, &r); GetClientRect(kid, &c);
  p = num(p, r.r - r.l); *p++ = ' '; p = num(p, r.b - r.t); *p++ = ' '; p = num(p, c.r); *p++ = ' '; p = num(p, c.b); *p++ = ' ';
  SetWindowPos(kid, 0, 0, 0, -4, -5, 0x16);
  GetWindowRect(kid, &r);
  p = num(p, r.r - r.l); *p++ = ' '; p = num(p, r.b - r.t); *p = 0;
  SetWindowTextA(GetDesktopWindow(), s);
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'ExitProcess@4'],
    user32: ['RegisterClassA@4', 'CreateWindowExA@48', 'DefWindowProcA@16', 'MoveWindow@24',
      'SetWindowPos@28', 'GetWindowRect@8', 'GetClientRect@8', 'SetWindowTextA@8', 'GetDesktopWindow@0'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-Wno-missing-braces', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'negative-size.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib']);
  return path.join(dir, 'negative-size.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'windowpos-negative-size-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=2000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] "([-0-9 ]+)"/.exec(out);
  assert(line, 'the program reported its sizes\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error/.test(l)).join('\n'));
  // MoveWindow: window w h, client w h; then SetWindowPos: window w h.
  assert.equal(line[1], '0 0 0 0 0 0', 'negative sizes are zero');
  console.log('PASS  MoveWindow/SetWindowPos treat a negative size as zero');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
