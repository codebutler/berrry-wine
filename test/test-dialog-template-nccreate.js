#!/usr/bin/env node
'use strict';

// A dialog template's controls are created as CreateWindowEx creates a
// window: a control of an application class hears WM_NCCREATE and then
// WM_CREATE, with the same CREATESTRUCT, before the dialog's WM_INITDIALOG.
// A control that attaches its own state in WM_NCCREATE -- SetWindowLong(hwnd,
// 0, object) -- needs it. The template path used to send WM_CREATE alone, so
// AOL Instant Messenger's _Oscar_Static ran with an empty slot, reported a
// zero minimum size, and its New User Wizard page sized the wizard's picture
// to nothing.
//
// The fixture registers a "Probe" class whose window procedure stores a
// marker in its extra bytes on WM_NCCREATE and checks it on WM_CREATE. A
// dialog template holding one Probe control is created twice: as an ordinary
// dialog (CreateDialogIndirectParamA) and as a wizard page (PropertySheetA).
// Each dialog procedure records, on WM_INITDIALOG, what its control heard.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L; typedef unsigned short W;
#define API __declspec(dllimport) __stdcall
typedef struct { U style; P proc; int cls, wnd; P inst, icon, cursor, brush; const char* menu; const char* name; } WC;
typedef struct { U size, flags; P inst; const void* res; P icon; const char* title; P proc; L lp; P cb; P ref; } PSP;
typedef struct { U size, flags; P parent, inst, icon; const char* caption; U pages, start; const PSP* ppsp; P cb; } PSH;
P API GetModuleHandleA(const char*); void API ExitProcess(U);
unsigned short API RegisterClassA(const WC*);
L API DefWindowProcA(P,U,U,L); L API SetWindowLongA(P,int,L); L API GetWindowLongA(P,int);
P API CreateDialogIndirectParamA(P,const void*,P,P,L); P API GetDlgItem(P,int); int API DestroyWindow(P);
int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void);
int API PropertySheetA(const PSH*);

static int nc, created, attached;
static char result[64]; static int len;
static L __stdcall probe(P h, U m, U w, L l) {
  if (m == 0x0081) { nc++; SetWindowLongA(h, 0, 0x1234); }
  if (m == 0x0001) { created++; attached = GetWindowLongA(h, 0) == 0x1234; }
  return DefWindowProcA(h, m, w, l);
}
static void note(const char* tag, P dlg) {
  P ctl = GetDlgItem(dlg, 100);
  int item = ctl != 0, kept = ctl && GetWindowLongA(ctl, 0) == 0x1234;
  while (*tag) result[len++] = *tag++;
  result[len++] = (char)('0' + item);
  result[len++] = (char)('0' + (nc > 9 ? 9 : nc));
  result[len++] = (char)('0' + (created > 9 ? 9 : created));
  result[len++] = (char)('0' + attached);
  result[len++] = (char)('0' + kept);
  result[len++] = ' ';
  nc = created = attached = 0;
}
static int __stdcall plainProc(P h, U m, U w, L l) { if (m == 0x0110) note("dialog=", h); return m == 0x0110; }
static int __stdcall pageProc(P h, U m, U w, L l) {
  if (m == 0x0110) {
    note("page=", h);
    result[len] = 0;
    SetWindowTextA(GetDesktopWindow(), result);
    ExitProcess(0);
  }
  return 0;
}

/* DLGTEMPLATE (no font) + one DLGITEMTEMPLATE of class "Probe", id 100. */
static W tmpl[64];
static int build(U style) {
  int n = 0, i; const char* cls = "Probe";
  tmpl[n++] = (W)style; tmpl[n++] = (W)(style >> 16);  /* style */
  tmpl[n++] = 0; tmpl[n++] = 0;                        /* exStyle */
  tmpl[n++] = 1;                                       /* cdit */
  tmpl[n++] = 0; tmpl[n++] = 0; tmpl[n++] = 200; tmpl[n++] = 100;
  tmpl[n++] = 0; tmpl[n++] = 0; tmpl[n++] = 0;         /* menu, class, title */
  if (n & 1) tmpl[n++] = 0;                            /* DWORD align */
  tmpl[n++] = 0; tmpl[n++] = 0x5000;                   /* WS_CHILD|WS_VISIBLE */
  tmpl[n++] = 0; tmpl[n++] = 0;
  tmpl[n++] = 4; tmpl[n++] = 4; tmpl[n++] = 60; tmpl[n++] = 40;
  tmpl[n++] = 100;
  for (i = 0; cls[i]; i++) tmpl[n++] = (W)cls[i];
  tmpl[n++] = 0;                                       /* class */
  tmpl[n++] = 0;                                       /* title */
  tmpl[n++] = 0;                                       /* creation data */
  return n;
}
void start(void) {
  P inst = GetModuleHandleA(0), dlg; PSP page = {0}; PSH head = {0};
  WC wc = {0, probe, 0, 4, inst, 0, 0, (P)6, 0, "Probe"}; RegisterClassA(&wc);
  build(0x10C80000);                                   /* WS_POPUP|WS_CAPTION|WS_VISIBLE */
  dlg = CreateDialogIndirectParamA(inst, tmpl, 0, (P)plainProc, 0);
  DestroyWindow(dlg);
  build(0x40C00000);                                   /* WS_CHILD|WS_CAPTION */
  page.size = sizeof page; page.flags = 1;             /* PSP_DLGINDIRECT */
  page.inst = inst; page.res = tmpl; page.proc = (P)pageProc;
  head.size = sizeof head; head.flags = 0x28;          /* PSH_PROPSHEETPAGE|PSH_WIZARD */
  head.inst = inst; head.pages = 1; head.ppsp = &page;
  PropertySheetA(&head);
  SetWindowTextA(GetDesktopWindow(), "page=never");
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['GetModuleHandleA@4', 'ExitProcess@4'],
    user32: ['RegisterClassA@4', 'DefWindowProcA@16', 'SetWindowLongA@12', 'GetWindowLongA@8',
      'CreateDialogIndirectParamA@20', 'GetDlgItem@8', 'DestroyWindow@4', 'SetWindowTextA@8',
      'GetDesktopWindow@0'],
    comctl32: ['PropertySheetA@4'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-Wno-missing-braces', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'template-nccreate.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib', 'comctl32.lib']);
  return path.join(dir, 'template-nccreate.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-template-nccreate-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=20000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"((?:dialog=\d{5} )?page=[^"]*)"/.exec(out);
  assert(line, 'the program finished and reported\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error/.test(l)).join('\n'));
  // Each group: the control exists, WM_NCCREATE count, WM_CREATE count,
  // whether WM_CREATE saw what WM_NCCREATE stored, and whether it is still
  // there at WM_INITDIALOG.
  assert.equal(line[1].trim(), 'dialog=11111 page=11111',
    'a template control hears WM_NCCREATE then WM_CREATE, in a dialog and on a property sheet page');
  console.log(`PASS  dialog template controls hear WM_NCCREATE before WM_CREATE (${line[1].trim()})`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
