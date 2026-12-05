#!/usr/bin/env node
'use strict';

// An SS_ICON control in a dialog template names its icon by ordinal, and the
// icon belongs to the module the template came from. A dialog created from a
// DLL (CreateDialogParam with the DLL's HMODULE) must therefore draw the DLL's
// icon. The static used to keep only the ordinal and look it up when it
// painted, after the dialog's resource context had ended, so it searched the
// EXE, found nothing and drew nothing: AOL Instant Messenger keeps its dialogs
// in AimRes.dll, and their icons never appeared.
//
// The fixture builds a resource DLL holding a solid red 32x32 icon and a
// dialog with one SS_ICON control, creates the dialog from it, and reads the
// pixel at the middle of the icon.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const exeSource = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
typedef struct { P hwnd; U msg; U w; L l; U time; int x, y; } MSG;
P API LoadLibraryA(const char*); void API ExitProcess(U); void API Sleep(U);
P API CreateDialogParamA(P,const char*,P,P,L); P API GetDC(P); int API ReleaseDC(P,P);
int API PeekMessageA(MSG*,P,U,U,U); L API DispatchMessageA(const MSG*);
int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void);
U API GetPixel(P,int,int);
static int __stdcall proc(P h, U m, U w, L l) { return m == 0x0110; }
void start(void) {
  P mod = LoadLibraryA("res.dll"), dlg, dc; MSG msg; int i; U px;
  char s[] = "pixel 000000";
  dlg = CreateDialogParamA(mod, (const char*)100, 0, (P)proc, 0);
  for (i = 0; i < 50; i++) { while (PeekMessageA(&msg, 0, 0, 0, 1)) DispatchMessageA(&msg); Sleep(10); }
  dc = GetDC(dlg);
  px = GetPixel(dc, 32, 32) & 0xFFFFFF;  /* the icon's middle */
  ReleaseDC(dlg, dc);
  for (i = 0; i < 6; i++) s[11 - i] = "0123456789abcdef"[(px >> (i * 4)) & 15];
  SetWindowTextA(GetDesktopWindow(), mod && dlg ? s : "pixel none");
  ExitProcess(0);
}
`;

// DIALOG units: 4 horizontal and 8 vertical per base unit, base 6x13, so the
// control at (11,10) 22x20 is the client box (16,16) 33x32 and a 32x32 icon
// centred in it covers (32,32).
const rcSource = `
1 ICON "red.ico"
100 DIALOG 0, 0, 120, 60
STYLE 0x10C80000
CAPTION "Icon"
BEGIN
  CONTROL 1, -1, "STATIC", 0x50000003, 11, 10, 22, 20
END
`;

function redIcon() {
  const w = 32, h = 32;
  const xor = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) xor.writeUInt32LE(0xFFFF0000, i * 4); // BGRA red, opaque
  const and = Buffer.alloc(4 * h);                                        // all opaque
  const bih = Buffer.alloc(40);
  bih.writeUInt32LE(40, 0); bih.writeInt32LE(w, 4); bih.writeInt32LE(h * 2, 8);
  bih.writeUInt16LE(1, 12); bih.writeUInt16LE(32, 14);
  bih.writeUInt32LE(xor.length + and.length, 20);
  const image = Buffer.concat([bih, xor, and]);
  const dir = Buffer.alloc(6 + 16);
  dir.writeUInt16LE(1, 2); dir.writeUInt16LE(1, 4);
  dir.writeUInt8(w, 6); dir.writeUInt8(h, 7);
  dir.writeUInt16LE(1, 10); dir.writeUInt16LE(32, 12);
  dir.writeUInt32LE(image.length, 14); dir.writeUInt32LE(dir.length, 18);
  return Buffer.concat([dir, image]);
}

function build(dir) {
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  fs.writeFileSync(path.join(dir, 'red.ico'), redIcon());
  fs.writeFileSync(path.join(dir, 'res.rc'), rcSource);
  run('llvm-windres', ['--target=pe-i386', '-O', 'coff', 'res.rc', 'res.o']);
  fs.writeFileSync(path.join(dir, 'dllmain.c'),
    'int __stdcall DllMain(void* h, unsigned long r, void* p) { return 1; }\n');
  const cc = (src, obj) => run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding',
    '-fno-stack-protector', '-fno-builtin', '-O1', '-Wall', '-Werror', '-c', src, '-o', obj]);
  cc('dllmain.c', 'dllmain.obj');
  run('ld', ['-mi386pe', '--dll', '--entry', '_DllMain@12', '--disable-dynamicbase',
    '--no-insert-timestamp', '-o', 'res.dll', 'dllmain.obj', 'res.o']);
  fs.writeFileSync(path.join(dir, 'fixture.c'), exeSource);
  const libs = {
    kernel32: ['LoadLibraryA@4', 'ExitProcess@4', 'Sleep@4'],
    user32: ['CreateDialogParamA@20', 'GetDC@4', 'ReleaseDC@8', 'PeekMessageA@20',
      'DispatchMessageA@4', 'SetWindowTextA@8', 'GetDesktopWindow@0'],
    gdi32: ['GetPixel@12'],
  };
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  cc('fixture.c', 'fixture.obj');
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'dll-icon.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib', 'gdi32.lib']);
  return path.join(dir, 'dll-icon.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dll-dialog-static-icon-'));
try {
  const exe = build(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=4000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"pixel ([0-9a-f]{6}|none)"/.exec(out);
  assert(line, 'the fixture reported a pixel\n' +
    out.split('\n').filter(l => /STUCK|UNIMPLEMENTED|unreachable|Error/.test(l)).join('\n'));
  // COLORREF is 0x00BBGGRR: pure red reads 0000ff.
  assert.equal(line[1], '0000ff', `the DLL's icon is drawn in its dialog (pixel ${line[1]})`);
  console.log('PASS  an SS_ICON in a DLL dialog draws the DLL\'s icon');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
