#!/usr/bin/env node
'use strict';

// A glyph whose strokes are narrower than a pixel must still draw. At 8 and
// 9 ppem Liberation Sans (Arial's substitute) leaves the stems of i and l
// unsnapped, about 0.7 pixel wide, and the hinted bounding box rounded each
// edge to the nearest pixel: 0.53..1.23 became 1..1, an empty box, so the
// glyph had no bitmap at all and dropout control never got to keep it. AOL
// Instant Messenger's 8-point captions lost every i and l that way.
//
// The fixture draws "il" in Arial at -8 and -9 pixels into a memory DC and
// counts the dark pixels with GetPixel.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
P API GetDC(P); int API ReleaseDC(P,P); P API CreateCompatibleDC(P); P API CreateCompatibleBitmap(P,int,int);
P API SelectObject(P,P); int API DeleteObject(P); int API DeleteDC(P); int API PatBlt(P,int,int,int,int,U);
P API CreateFontA(int,int,int,int,int,U,U,U,U,U,U,U,U,const char*);
int API TextOutA(P,int,int,const char*,int); U API GetPixel(P,int,int); int API SetBkMode(P,int);
U API SetTextColor(P,U); int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void); void API ExitProcess(U);
static int ink(P dc, int height) {
  P font = CreateFontA(height, 0, 0, 0, 400, 0, 0, 0, 0, 0, 0, 0, 0, "Arial");
  P old = SelectObject(dc, font);
  PatBlt(dc, 0, 0, 40, 20, 0x00FF0062); /* WHITENESS */
  TextOutA(dc, 4, 2, "il", 2);
  int n = 0;
  for (int y = 0; y < 20; ++y) for (int x = 0; x < 40; ++x) if ((GetPixel(dc, x, y) & 0xFFFFFF) != 0xFFFFFF) ++n;
  SelectObject(dc, old); DeleteObject(font);
  return n;
}
void start(void) {
  P screen = GetDC(0), dc = CreateCompatibleDC(screen), bitmap = CreateCompatibleBitmap(screen, 40, 20);
  P old = SelectObject(dc, bitmap);
  SetBkMode(dc, 1); SetTextColor(dc, 0);
  int a = ink(dc, -8), b = ink(dc, -9), c = ink(dc, -11);
  SelectObject(dc, old); DeleteObject(bitmap); DeleteDC(dc); ReleaseDC(0, screen);
  char s[] = "ink 000 000 000";
  int v[3] = {a, b, c};
  for (int i = 0; i < 3; ++i) { int q = v[i] > 999 ? 999 : v[i]; s[4 + i * 4] = '0' + q / 100; s[5 + i * 4] = '0' + q / 10 % 10; s[6 + i * 4] = '0' + q % 10; }
  SetWindowTextA(GetDesktopWindow(), s);
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['ExitProcess@4'],
    user32: ['GetDC@4', 'ReleaseDC@8', 'SetWindowTextA@8', 'GetDesktopWindow@0'],
    gdi32: ['CreateCompatibleDC@4', 'CreateCompatibleBitmap@12', 'SelectObject@8', 'DeleteObject@4',
      'DeleteDC@4', 'PatBlt@24', 'CreateFontA@56', 'TextOutA@20', 'GetPixel@12', 'SetBkMode@8', 'SetTextColor@8'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'thin-stem.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib', 'gdi32.lib']);
  return path.join(dir, 'thin-stem.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truetype-thin-stem-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=4000'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"ink (\d+) (\d+) (\d+)"/.exec(out);
  assert(line, 'the fixture reported its pixel counts\n' + out.split('\n').slice(-20).join('\n'));
  const [, at8, at9, at11] = line.map(Number);
  assert(at11 > 0, `the -11 control draws (${at11} dark pixels)`);
  assert(at8 > 0, `Arial -8 "il" draws (${at8} dark pixels)`);
  assert(at9 > 0, `Arial -9 "il" draws (${at9} dark pixels)`);
  console.log(`PASS  sub-pixel stems keep a bitmap: Arial "il" at -8/-9/-11 draws ${at8}/${at9}/${at11} pixels`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
