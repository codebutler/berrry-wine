#!/usr/bin/env node
'use strict';

// WH_CALLWNDPROC: USER calls the thread's hook chain before every message it
// *sends* to a window procedure -- SendMessage and the messages USER sends
// itself (CreateWindowEx's WM_NCCREATE/WM_CREATE among them) -- with
// HC_ACTION, wParam nonzero for a send from the current thread, and lParam
// pointing at a CWPSTRUCT. Posted messages that DispatchMessage delivers are
// not hooked. AOL Instant Messenger's oscarui.dll creates its custom controls
// under such a hook and attaches each control object from WM_NCCREATE with
// SetWindowLong(hwnd, 0, obj); with SetWindowsHookEx failing, every control
// treated all of its messages as DefWindowProc and its tab strip never drew.
//
// The fixture checks: the hook sees WM_NCCREATE of a top-level and of a child
// window before their window procedures, and what it stores with
// SetWindowLong is visible to their WM_NCCREATE and WM_CREATE; an explicit
// SendMessage is hooked once with the right CWPSTRUCT and a nonzero wParam; a
// posted message is not; two hooks run newest first through CallNextHookEx; a
// built-in BUTTON's message is hooked; with a WH_CBT hook installed as well
// (creation then continues from the CBT hook's return) WM_NCCREATE of a child
// and of a top-level window are still hooked first; a send made inside the
// hook is hooked, a window created inside it leaves the outer window's
// CREATESTRUCT intact, and a subclass it installs (on a custom window's
// WM_NCCREATE, a BUTTON's WM_CREATE) receives that message; nothing is hooked
// after UnhookWindowsHookEx.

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
typedef struct { L lParam; U wParam; U message; P hwnd; } CWP;
P API GetModuleHandleA(const char*); U API GetCurrentThreadId(void); void API ExitProcess(U);
unsigned short API RegisterClassA(const WC*);
P API CreateWindowExA(U,const char*,const char*,U,int,int,int,int,P,P,P,P);
L API DefWindowProcA(P,U,U,L); L API SendMessageA(P,U,U,L); int API PostMessageA(P,U,U,L);
int API PeekMessageA(MSG*,P,U,U,U); L API DispatchMessageA(const MSG*);
int API SetWindowTextA(P,const char*); L API SetWindowLongA(P,int,L); L API GetWindowLongA(P,int);
P API SetWindowsHookExA(int,P,P,U); int API UnhookWindowsHookEx(P); L API CallNextHookEx(P,int,U,L);
L API CallWindowProcA(P,P,U,U,L);
typedef struct { L params; P inst, menu, parent; int cy, cx, y, x; L style; const char *name, *cls; U exStyle; } CS;

static P hA, hB, hC, child, top, button, child2, top2;
static int armed;                     /* the next hooked WM_NCCREATE attaches 0x1234 */
static int creating;                  /* 'T' or 'K': the window CreateWindowEx is making */
static P ncHwnd[16]; static int ncOrder[16]; static int ncCount;
static int kidSeenNc, topSeenNc;      /* window procedure already saw its WM_NCCREATE */
static int kidNcVal, kidCVal, topNcVal, topCVal;
static int s401, s401ok, s401flag, h402, got402, h405, h406, got406, badCode;
static char seq[8]; static int seqLen;

/* Nested work inside the hook: a send, a window creation, a subclass. */
static int nestSend, h408, nestCreate, subArm, subNc, btnArm, btnSubCreate;
static P outer, oldButtonProc; static L outerNc, outerC;
static L __stdcall kid(P h, U m, U w, L l);
static L __stdcall sub(P h, U m, U w, L l) { if (m == 0x0081) subNc++; return kid(h, m, w, l); }
static L __stdcall buttonSub(P h, U m, U w, L l) { if (m == 0x0001) btnSubCreate++; return CallWindowProcA(oldButtonProc, h, m, w, l); }
static void note(int which, int code, U w, CWP* c) {
  if (code != 0) { badCode++; return; }
  if (which == 'A' && c->message == 0x0081) {
    if (ncCount < 16) {
      ncHwnd[ncCount] = c->hwnd;
      ncOrder[ncCount] = !(creating == 'K' ? kidSeenNc : topSeenNc);
      ncCount++;
    }
    if (armed) { armed = 0; SetWindowLongA(c->hwnd, 0, 0x1234); }
  }
  if (which == 'A' && c->message == 0x0401) {
    s401++;
    s401ok = c->hwnd == child && c->wParam == 0x11 && c->lParam == 0x22;
    s401flag = w != 0;
  }
  if (which == 'A' && c->message == 0x0402) h402++;
  if (which == 'A' && c->message == 0x0407 && nestSend) { nestSend = 0; SendMessageA(top, 0x0408, 0, 0); }
  if (which == 'A' && c->message == 0x0408 && c->hwnd == top) h408++;
  if (which == 'A' && c->message == 0x0081 && nestCreate) {
    nestCreate = 0; outer = c->hwnd;
    CreateWindowExA(0, "Kid", "", 0x40000000, 0, 0, 10, 10, top, (P)11, 0, (P)0x7777);
  }
  if (which == 'A' && c->message == 0x0081 && subArm) { subArm = 0; SetWindowLongA(c->hwnd, -4, (L)sub); }
  if (which == 'A' && c->message == 0x0001 && btnArm) {
    btnArm = 0; oldButtonProc = (P)SetWindowLongA(c->hwnd, -4, (L)buttonSub);
  }
  if (c->message == 0x0403 && seqLen < 7) seq[seqLen++] = (char)which;
  if (which == 'A' && c->message == 0x0405 && c->hwnd == button) h405++;
  if (c->message == 0x0406) h406++;
}
static L __stdcall hookA(int code, U w, L l) { note('A', code, w, (CWP*)l); return CallNextHookEx(hA, code, w, l); }
static L __stdcall hookB(int code, U w, L l) { note('B', code, w, (CWP*)l); return CallNextHookEx(hB, code, w, l); }
static int cbtCreates;
static L __stdcall cbt(int code, U w, L l) { if (code == 3) cbtCreates++; return CallNextHookEx(hC, code, w, l); }

static L __stdcall kid(P h, U m, U w, L l) {
  if (m == 0x0081) { kidSeenNc = 1; kidNcVal = GetWindowLongA(h, 0) == 0x1234; }
  if (h == outer && m == 0x0081) outerNc = ((CS*)l)->params;
  if (h == outer && m == 0x0001) outerC = ((CS*)l)->params;
  if (m == 0x0001) kidCVal = GetWindowLongA(h, 0) == 0x1234;
  if (m == 0x0402) got402++;
  if (m == 0x0406) got406++;
  if (m >= 0x0401 && m <= 0x0406) return 0;
  return DefWindowProcA(h, m, w, l);
}
static L __stdcall topProc(P h, U m, U w, L l) {
  if (m == 0x0081) { topSeenNc = 1; topNcVal = GetWindowLongA(h, 0) == 0x1234; }
  if (m == 0x0001) topCVal = GetWindowLongA(h, 0) == 0x1234;
  return DefWindowProcA(h, m, w, l);
}
static int countNc(P h, int* order) {
  int n = 0, i; *order = 0;
  for (i = 0; i < ncCount; i++) if (ncHwnd[i] == h) { n++; *order = ncOrder[i]; }
  return n;
}
static char* put(char* p, const char* s) { while (*s) *p++ = *s++; return p; }
static char* num(char* p, int v) { if (v < 0) { *p++ = '-'; v = -v; } if (v > 9) *p++ = '+'; else *p++ = (char)('0' + v); return p; }
void start(void) {
  P inst = GetModuleHandleA(0); MSG msg; int ok, ok2, order, cbtKid, cbtTop, kidResult; char s[200]; char* p = s;
  WC wc = {0, kid, 0, 4, inst, 0, 0, (P)6, 0, "Kid"}; RegisterClassA(&wc);
  wc.proc = topProc; wc.name = "Top"; RegisterClassA(&wc);
  hA = SetWindowsHookExA(4, (P)hookA, 0, GetCurrentThreadId());
  armed = 1; creating = 'T';
  top = CreateWindowExA(0, "Top", "cwp", 0x10cf0000, 10, 10, 400, 300, 0, 0, inst, 0);
  while (PeekMessageA(&msg, 0, 0, 0, 1)) DispatchMessageA(&msg);
  armed = 1; creating = 'K';
  child = CreateWindowExA(0, "Kid", "", 0x50000000, 10, 10, 60, 40, top, (P)7, inst, 0);
  kidResult = countNc(child, &order) * 1000 + order * 100 + kidNcVal * 10 + kidCVal;
  SendMessageA(child, 0x0401, 0x11, 0x22);
  PostMessageA(child, 0x0402, 0, 0);
  while (PeekMessageA(&msg, 0, 0, 0, 1)) DispatchMessageA(&msg);
  hB = SetWindowsHookExA(4, (P)hookB, 0, GetCurrentThreadId());
  SendMessageA(child, 0x0403, 0, 0);
  button = CreateWindowExA(0, "BUTTON", "b", 0x50000000, 80, 10, 60, 20, top, (P)8, inst, 0);
  SendMessageA(button, 0x0405, 0, 0);
  /* Under a WH_CBT hook too (MFC's shape): creation then resumes from the CBT
     hook's continuation, and WH_CALLWNDPROC must still see WM_NCCREATE. */
  hC = SetWindowsHookExA(5, (P)cbt, 0, GetCurrentThreadId());
  kidSeenNc = kidNcVal = kidCVal = 0; armed = 1; creating = 'K';
  child2 = CreateWindowExA(0, "Kid", "", 0x50000000, 10, 60, 60, 40, top, (P)9, inst, 0);
  cbtKid = countNc(child2, &order) * 1000 + order * 100 + kidNcVal * 10 + kidCVal;
  topSeenNc = topNcVal = topCVal = 0; armed = 1; creating = 'T';
  top2 = CreateWindowExA(0, "Top", "cwp2", 0x10cf0000, 30, 30, 300, 200, 0, 0, inst, 0);
  cbtTop = countNc(top2, &order) * 1000 + order * 100 + topNcVal * 10 + topCVal;
  ok2 = UnhookWindowsHookEx(hC);
  /* A send made from inside the hook is hooked too. */
  nestSend = 1; SendMessageA(child, 0x0407, 0, 0);
  /* A window created from inside the hook during another's WM_NCCREATE:
     the outer window still gets its own CREATESTRUCT. */
  nestCreate = 1;
  CreateWindowExA(0, "Kid", "", 0x40000000, 0, 0, 10, 10, top, (P)10, inst, (P)0x5151);
  /* A subclass the hook installs during WM_NCCREATE receives that message. */
  subArm = 1;
  CreateWindowExA(0, "Kid", "", 0x40000000, 0, 0, 10, 10, top, (P)12, inst, 0);
  /* ...and for a built-in control's WM_CREATE. */
  btnArm = 1;
  CreateWindowExA(0, "BUTTON", "s", 0x40000000, 0, 0, 10, 10, top, (P)13, inst, 0);
  ok = UnhookWindowsHookEx(hB) + UnhookWindowsHookEx(hA);
  SendMessageA(child, 0x0406, 0, 0);
  p = put(p, "hooks="); p = num(p, (hA != 0) + (hB != 0)); p = num(p, ok);
  p = put(p, " top="); p = num(p, countNc(top, &order)); p = num(p, order); p = num(p, topNcVal); p = num(p, topCVal);
  p = put(p, " kid="); p = num(p, kidResult / 1000); p = num(p, kidResult / 100 % 10); p = num(p, kidResult / 10 % 10); p = num(p, kidResult % 10);
  p = put(p, " send="); p = num(p, s401); p = num(p, s401ok); p = num(p, s401flag);
  p = put(p, " post="); p = num(p, h402); p = num(p, got402);
  p = put(p, " lifo="); seq[seqLen] = 0; p = put(p, seqLen ? seq : "-");
  p = put(p, " button="); p = num(p, h405);
  p = put(p, " cbt="); p = num(p, cbtCreates); p = num(p, ok2);
  p = put(p, " cbtkid="); p = num(p, cbtKid / 1000); p = num(p, cbtKid / 100 % 10); p = num(p, cbtKid / 10 % 10); p = num(p, cbtKid % 10);
  p = put(p, " cbttop="); p = num(p, cbtTop / 1000); p = num(p, cbtTop / 100 % 10); p = num(p, cbtTop / 10 % 10); p = num(p, cbtTop % 10);
  p = put(p, " nest="); p = num(p, h408); p = num(p, outerNc == 0x5151); p = num(p, outerC == 0x5151);
  p = put(p, " sub="); p = num(p, subNc); p = num(p, btnSubCreate);
  p = put(p, " unhooked="); p = num(p, h406); p = num(p, got406);
  p = put(p, " code="); p = num(p, badCode);
  *p = 0;
  SetWindowTextA(top, s);
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'GetCurrentThreadId@0', 'ExitProcess@4'],
    user32: ['RegisterClassA@4', 'CreateWindowExA@48', 'DefWindowProcA@16', 'SendMessageA@16',
      'PostMessageA@16', 'PeekMessageA@20', 'DispatchMessageA@4', 'SetWindowTextA@8',
      'SetWindowLongA@12', 'GetWindowLongA@8', 'SetWindowsHookExA@16', 'UnhookWindowsHookEx@4',
      'CallNextHookEx@16', 'CallWindowProcA@20'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-Wno-missing-braces', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'callwndproc.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib']);
  return path.join(dir, 'callwndproc.exe');
}

const expected = 'hooks=22 top=1111 kid=1111 send=111 post=01 lifo=BA button=1 cbt=21 cbtkid=1111 cbttop=1111 nest=111 sub=11 unhooked=01 code=0';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'callwndproc-hook-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=40000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const title = /\[SetWindowText\] "(hooks=[^"]*)"/.exec(out);
  assert(title, 'the program finished and reported\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error/.test(l)).join('\n'));
  assert.equal(title[1], expected, 'WH_CALLWNDPROC delivery');
  console.log(`PASS  WH_CALLWNDPROC sees sent messages only, in chain order (${title[1]})`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
