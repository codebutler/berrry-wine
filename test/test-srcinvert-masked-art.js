#!/usr/bin/env node
'use strict';

// SRCINVERT from an 8bpp bitmap onto a true-colour surface xors colours in a
// Win32 program. The emulator also xored palette INDEXES whenever the
// destination colour happened to be in the source's palette, a Win16 DDB rule
// (JezzBall's sprite strips) that applied to every program. AOL Instant
// Messenger draws its artwork with the classic transparent blit -- SRCINVERT,
// SRCAND with a monochrome mask, SRCINVERT -- and the second SRCINVERT lands
// on black: black was in the art's palette, so index 36 ^ 32 = 4 turned its
// New User Wizard's blue picture tan.
//
// The fixture runs that blit with an 8bpp DIB whose palette puts blue at 32,
// black at 36 and tan at 4, over a grey ground, and reads the result.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const source = String.raw`
typedef unsigned long U; typedef void* P; typedef long L;
#define API __declspec(dllimport) __stdcall
P API GetDC(P); P API CreateCompatibleDC(P); P API CreateCompatibleBitmap(P,int,int);
P API SelectObject(P,P); P API CreateDIBitmap(P,const void*,U,const void*,const void*,U);
P API CreateBitmap(int,int,U,U,const void*); U API SetBkColor(P,U); P API CreateSolidBrush(U);
int API BitBlt(P,int,int,int,int,P,int,int,U); int API PatBlt(P,int,int,int,int,U); U API GetPixel(P,int,int);
int API SetWindowTextA(P,const char*); P API GetDesktopWindow(void); void API ExitProcess(U);
static unsigned char dib[40 + 1024 + 16];
static char* hex(char* p, U v) { int i; for (i = 5; i >= 0; i--) *p++ = "0123456789abcdef"[(v >> (i * 4)) & 15]; return p; }
static void put32(int at, U v) { dib[at] = (unsigned char)v; dib[at+1] = (unsigned char)(v>>8); dib[at+2] = (unsigned char)(v>>16); dib[at+3] = (unsigned char)(v>>24); }
void start(void) {
  P screen = GetDC(0), dst = CreateCompatibleDC(screen), art = CreateCompatibleDC(screen), mdc = CreateCompatibleDC(screen);
  P abm, mono; char s[32]; char* p = s; int i;
  put32(0, 40); put32(4, 4); put32(8, 4); put32(12, 1 | (8 << 16)); put32(32, 256);
  for (i = 0; i < 256; i++) put32(40 + i * 4, 0x00102030 + i);   /* distinct, never black */
  put32(40 + 32 * 4, 0x000000CC);                                 /* 32: blue  (RGBQUAD B,G,R) */
  put32(40 + 36 * 4, 0x00000000);                                 /* 36: black */
  put32(40 + 4 * 4, 0x00CC9933);                                  /* 4: tan */
  for (i = 0; i < 16; i++) dib[40 + 1024 + i] = 32;
  SelectObject(dst, CreateCompatibleBitmap(screen, 4, 4));
  SelectObject(dst, CreateSolidBrush(0x00C0C0C0)); PatBlt(dst, 0, 0, 4, 4, 0x00F00021);
  abm = CreateDIBitmap(screen, dib, 4, dib + 40 + 1024, dib, 0); SelectObject(art, abm);
  mono = CreateBitmap(4, 4, 1, 1, 0); SelectObject(mdc, mono);
  BitBlt(dst, 0, 0, 4, 4, art, 0, 0, 0x00660046);            /* SRCINVERT */
  SetBkColor(art, 0x00FF00FF);
  BitBlt(mdc, 0, 0, 4, 4, art, 0, 0, 0x00CC0020);             /* mask keyed on magenta */
  BitBlt(dst, 0, 0, 4, 4, mdc, 0, 0, 0x008800C6);             /* SRCAND */
  BitBlt(dst, 0, 0, 4, 4, art, 0, 0, 0x00660046);             /* SRCINVERT */
  p = hex(p, GetPixel(dst, 1, 1) & 0xFFFFFF); *p = 0;
  SetWindowTextA(GetDesktopWindow(), s);
  ExitProcess(0);
}
`;

function buildFixture(dir) {
  fs.writeFileSync(path.join(dir, 'fixture.c'), source);
  const libs = {
    kernel32: ['ExitProcess@4'],
    user32: ['GetDC@4', 'SetWindowTextA@8', 'GetDesktopWindow@0'],
    gdi32: ['CreateCompatibleDC@4', 'CreateCompatibleBitmap@12', 'SelectObject@8', 'CreateDIBitmap@24',
      'BitBlt@36', 'GetPixel@12', 'CreateBitmap@20', 'SetBkColor@8', 'CreateSolidBrush@4', 'PatBlt@24'],
  };
  const run = (cmd, args) => cp.execFileSync(cmd, args, { cwd: dir, timeout: 15000 });
  for (const [dll, names] of Object.entries(libs)) {
    fs.writeFileSync(path.join(dir, dll + '.def'), `LIBRARY ${dll}.dll\nEXPORTS\n${names.join('\n')}\n`);
    run('llvm-dlltool', ['-m', 'i386', '-k', '-d', dll + '.def', '-l', dll + '.lib']);
  }
  run('clang', ['--target=i686-pc-windows-msvc', '-ffreestanding', '-fno-stack-protector',
    '-fno-builtin', '-O1', '-Wall', '-Werror', '-c', 'fixture.c', '-o', 'fixture.obj']);
  run('ld', ['-mi386pe', '--entry', '_start', '--subsystem', 'windows',
    '--disable-dynamicbase', '--no-insert-timestamp', '-o', 'masked-art.exe', 'fixture.obj',
    'kernel32.lib', 'user32.lib', 'gdi32.lib']);
  return path.join(dir, 'masked-art.exe');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srcinvert-masked-art-'));
try {
  const exe = buildFixture(dir);
  const result = cp.spawnSync(process.execPath,
    [path.join(__dirname, 'run.js'), `--exe=${exe}`, '--max-batches=500'],
    { encoding: 'utf8', timeout: 120000 });
  const out = `${result.stdout}\n${result.stderr}`;
  const line = /\[SetWindowText\] .*?"([0-9a-f]{6})"/.exec(out);
  assert(line, 'the fixture reported a pixel\n' + out.split('\n').slice(-15).join('\n'));
  // COLORREF 0x00BBGGRR: the art's blue (0,0,204) reads cc0000; tan would be 3399cc.
  assert.equal(line[1], 'cc0000', `the masked art keeps its colour (pixel ${line[1]})`);
  console.log('PASS  Win32 SRCINVERT from an 8bpp bitmap xors colours, not palette indexes');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
