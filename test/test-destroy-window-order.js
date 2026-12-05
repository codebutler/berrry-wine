#!/usr/bin/env node
'use strict';

// DestroyWindow notifies a tree in two passes. WM_DESTROY goes to the window
// being destroyed first and then down through its children, while they all
// still exist; WM_NCDESTROY goes to the children first and the window last.
// So a window's WM_DESTROY handler can still reach its children, and is the
// natural place to tear down objects attached to them. AOL Instant
// Messenger's buddy list frees each rich-text control's object from its
// parent's WM_DESTROY; with the children destroyed (and their objects
// deleted by their own WM_NCDESTROY) before the parent heard WM_DESTROY,
// closing the buddy list called a virtual on a freed object.
//
// The fixture destroys two trees. P has children A (with a child G) and B;
// every procedure logs its WM_DESTROY as an upper-case letter and its
// WM_NCDESTROY as the lower-case one, and P's WM_DESTROY checks that A, G
// and B are all still windows. Q has a child C and destroys C itself from
// its WM_DESTROY, which must deliver C's two messages there, once each.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
typedef struct { U style; P proc; int cls, wnd; P inst, icon, cursor, brush; const char* menu; const char* name; } WC;
P API GetModuleHandleA(const char*); void API ExitProcess(U);
unsigned short API RegisterClassA(const WC*);
P API CreateWindowExA(U,const char*,const char*,U,int,int,int,int,P,P,P,P);
L API DefWindowProcA(P,U,U,L); int API DestroyWindow(P); int API IsWindow(P);
int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void);

static P p, a, g, b, q, c;
static char log[32]; static int n;
static int aliveInP, cGoneInQ, cInsideQ;
static void note(P h, U m) {
  char ch = h == p ? 'P' : h == a ? 'A' : h == g ? 'G' : h == b ? 'B' : h == q ? 'Q' : h == c ? 'C' : '?';
  if (m == 0x0082) ch = (char)(ch + 32);
  if (n < 31) log[n++] = ch;
}
static L __stdcall proc(P h, U m, U w, L l) {
  if (m == 0x0002 || m == 0x0082) note(h, m);
  if (m == 0x0002 && h == p) aliveInP = IsWindow(a) && IsWindow(g) && IsWindow(b);
  if (m == 0x0002 && h == q) {
    int before = n;
    DestroyWindow(c);
    cGoneInQ = !IsWindow(c);
    cInsideQ = n - before;
  }
  return DefWindowProcA(h, m, w, l);
}
void start(void) {
  P inst = GetModuleHandleA(0); char s[64]; char* o = s; const char* t; int i;
  WC wc = {0, proc, 0, 0, inst, 0, 0, (P)6, 0, "Node"}; RegisterClassA(&wc);
  p = CreateWindowExA(0, "Node", "p", 0x10cf0000, 10, 10, 300, 200, 0, 0, inst, 0);
  a = CreateWindowExA(0, "Node", "", 0x50000000, 0, 0, 50, 50, p, (P)1, inst, 0);
  g = CreateWindowExA(0, "Node", "", 0x50000000, 0, 0, 20, 20, a, (P)2, inst, 0);
  b = CreateWindowExA(0, "Node", "", 0x50000000, 60, 0, 50, 50, p, (P)3, inst, 0);
  q = CreateWindowExA(0, "Node", "q", 0x10cf0000, 40, 40, 300, 200, 0, 0, inst, 0);
  c = CreateWindowExA(0, "Node", "", 0x50000000, 0, 0, 50, 50, q, (P)4, inst, 0);
  DestroyWindow(p);
  log[n++] = '|';
  DestroyWindow(q);
  log[n] = 0;
  for (t = "order="; *t; ) *o++ = *t++;
  for (i = 0; log[i]; i++) *o++ = log[i];
  for (t = " alive="; *t; ) *o++ = *t++;
  *o++ = (char)('0' + aliveInP);
  for (t = " nested="; *t; ) *o++ = *t++;
  *o++ = (char)('0' + cGoneInQ); *o++ = (char)('0' + cInsideQ);
  *o = 0;
  SetWindowTextA(GetDesktopWindow(), s);
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'ExitProcess@4'],
    user32: ['RegisterClassA@4', 'CreateWindowExA@48', 'DefWindowProcA@16', 'DestroyWindow@4',
      'IsWindow@4', 'SetWindowTextA@8', 'GetDesktopWindow@0'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-Wno-missing-braces', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'destroy-order.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib']);
  return path.join(dir, 'destroy-order.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'destroy-window-order-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=20000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"order=([^ "]*) alive=(\d) nested=(\d)(\d)"/.exec(out);
  assert(line, 'the program finished and reported\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error/.test(l)).join('\n'));
  const [, order, alive, cGone, cInside] = line;
  const [first, second] = order.split('|');

  // Tree P: every letter once, P's WM_DESTROY first and its WM_NCDESTROY last,
  // all WM_DESTROYs before any WM_NCDESTROY, A before its child G going down
  // and G before A coming back up.
  assert.equal([...first].sort().join(''), 'ABGPabgp', `P's tree hears each message once (${first})`);
  assert.equal(first[0], 'P', `the destroyed window hears WM_DESTROY first (${first})`);
  assert.equal(first.at(-1), 'p', `the destroyed window hears WM_NCDESTROY last (${first})`);
  assert.match(first, /^[A-Z]+[a-z]+$/, `WM_DESTROY reaches the whole tree before any WM_NCDESTROY (${first})`);
  assert(first.indexOf('A') < first.indexOf('G'), `WM_DESTROY: parent before child (${first})`);
  assert(first.indexOf('g') < first.indexOf('a'), `WM_NCDESTROY: child before parent (${first})`);
  assert.equal(alive, '1', 'children are still windows during their parent\'s WM_DESTROY');

  // Tree Q: Q's WM_DESTROY destroys C, whose two messages arrive right there.
  assert.equal(second, 'QCcq', `a child destroyed from its parent's WM_DESTROY (${second})`);
  assert.equal(cGone, '1', 'the child is gone when DestroyWindow returns');
  assert.equal(cInside, '2', 'the child hears WM_DESTROY and WM_NCDESTROY inside its parent\'s WM_DESTROY');
  console.log(`PASS  DestroyWindow: WM_DESTROY top-down, WM_NCDESTROY bottom-up (${order})`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
