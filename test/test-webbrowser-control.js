#!/usr/bin/env node
'use strict';

// Game Maker 7/8 runners (Delphi) carry a TWebBrowser on their splash form,
// so every GM game activates CLSID_WebBrowser while its forms stream in.
// Without the class, Spelunky Classic died with EOleSysError before loading;
// with a site-less stub it died in TOleControl.SetParent's GetClientSite.
// This drives the blank control's contract natively (09a7l-webbrowser.wat):
// CoCreateInstance + interfaces, GetMiscStatus/extent/class id, and the
// client-site reference the object owns -- AddRef before publish, Release of
// the former site after, AddRef'd GetClientSite, Release on final Release --
// through the real OLE guest-callback continuation (operations 2 and 39).
//
// AOL Instant Messenger 4.8's news ticker goes further, and so does the rest
// of this test (operations 5, 6, 8 and 40): Advise/Unadvise/EnumAdvise over a
// held guest sink, OnClose on Close, sinks given back by the final Release,
// DoVerb in-place activation walking IOleInPlaceSite into a real child window
// of the container's window at the rectangle GetWindowContext gave,
// SetObjectRects, InPlaceDeactivate, UI activation and its undoing in Close,
// and the IWebBrowser2 properties plus Navigate/Navigate2 recording the URL.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { bootRenderHarness } = require('./render-helper');

const call = (name, n) => {
  const params = Array.from({ length: n }, (_, i) => `(param $a${i} i32)`).join(' ');
  const args = Array.from({ length: 5 }, (_, i) => i < n ? `(local.get $a${i})` : '(i32.const 0)').join(' ');
  return `(func (export "t_${name}") (param $esp i32) ${params} (result i32)
    (i32.store offset=16 (global.get $reg_base) (local.get $esp))
    (call $handle_${name} ${args} (i32.const 0))
    (i32.load offset=0 (global.get $reg_base)))`;
};
const extraWat = String.raw`
  (func (export "t_cocreate") (param $esp i32) (param $clsid i32) (param $iid i32) (param $out i32) (result i32)
    (i32.store offset=16 (global.get $reg_base) (local.get $esp))
    (call $handle_CoCreateInstance (local.get $clsid) (i32.const 0) (i32.const 1)
      (local.get $iid) (local.get $out) (i32.const 0))
    (i32.load offset=0 (global.get $reg_base)))
  ${call('WebBrowser_QueryInterface', 3)}
  ${call('WebBrowser_Release', 1)}
  ${call('WebBrowserOleObject_GetMiscStatus', 3)}
  ${call('WebBrowserOleObject_GetExtent', 3)}
  ${call('WebBrowserOleObject_SetExtent', 3)}
  ${call('WebBrowserOleObject_GetUserClassID', 2)}
  ${call('WebBrowserOleObject_SetClientSite', 2)}
  ${call('WebBrowserOleObject_GetClientSite', 2)}
  ${call('WebBrowserOleObject_Advise', 3)}
  ${call('WebBrowserOleObject_Unadvise', 2)}
  ${call('WebBrowserOleObject_EnumAdvise', 2)}
  ${call('WebBrowserOleObject_Close', 2)}
  ${call('WebBrowserOleObject_DoVerb', 5)}
  ${call('WebBrowserInPlaceObject_GetWindow', 2)}
  ${call('WebBrowserInPlaceObject_InPlaceDeactivate', 1)}
  ${call('WebBrowserInPlaceObject_UIDeactivate', 1)}
  ${call('WebBrowserInPlaceObject_SetObjectRects', 3)}
  ${call('WebBrowserViewObject_SetAdvise', 4)}
  ${call('WebBrowserViewObject_GetAdvise', 4)}
  ${call('WebBrowserViewObject_GetExtent', 5)}
  ${call('WebBrowserViewObject_GetColorSet', 5)}
  ${call('WebBrowserViewObject_Freeze', 5)}
  ${call('WebBrowserViewObject_Unfreeze', 2)}
  ${call('WebBrowserViewObject_Draw', 5)}
  (func (export "t_pixel") (param $hdc i32) (param $x i32) (param $y i32) (result i32)
    (local $desc i32)
    (local.set $desc (global.get $GDI_BLIT_DST_DESC))
    (if (result i32) (call $gdi_surface_descriptor (local.get $hdc) (local.get $desc))
      (then (call $gdi_raster_get_pixel (local.get $desc)
        (call $gdi_line_map_x (local.get $desc) (local.get $x))
        (call $gdi_line_map_y (local.get $desc) (local.get $y))))
      (else (i32.const -1))))
  ${call('IWebBrowser2_get_Silent', 2)}
  ${call('IWebBrowser2_put_Silent', 2)}
  ${call('IWebBrowser2_get_Visible', 2)}
  ${call('IWebBrowser2_put_Visible', 2)}
  ${call('IWebBrowser2_get_Busy', 2)}
  ${call('IWebBrowser2_get_ReadyState', 2)}
  ${call('IWebBrowser2_get_LocationURL', 2)}
  ${call('IWebBrowser2_Navigate', 5)}
  ${call('IWebBrowser2_Navigate2', 5)}
  ;; A container window: a native top-level the view can be a child of.
  (func (export "t_make_parent") (result i32)
    (local $top i32)
    (local.set $top (global.get $next_hwnd))
    (global.set $next_hwnd (i32.add (global.get $next_hwnd) (i32.const 1)))
    (call $host_register_dialog_frame
      (local.get $top) (i32.const 0) (i32.const 0)
      (i32.const 200) (i32.const 150) (i32.const 0))
    (call $wnd_table_set (local.get $top) (global.get $WNDPROC_CTRL_NATIVE))
    (drop (call $wnd_set_style (local.get $top) (i32.const 0x90000000)))
    (local.get $top))
  (func (export "t_view") (param $this i32) (result i32)
    (call $gl32 (call $webbrowser_state (local.get $this))))
  (func (export "t_wnd_live") (param $hwnd i32) (result i32)
    (i32.ge_s (call $wnd_table_find (local.get $hwnd)) (i32.const 0)))
  (func (export "t_wnd_parent") (param $hwnd i32) (result i32) (call $wnd_get_parent (local.get $hwnd)))
  (func (export "t_wnd_style") (param $hwnd i32) (result i32) (call $wnd_get_style (local.get $hwnd)))
  (func (export "t_ctrl_class") (param $hwnd i32) (result i32) (call $ctrl_table_get_class (local.get $hwnd)))
  (func (export "t_xy") (param $hwnd i32) (result i32) (call $ctrl_get_xy_packed (local.get $hwnd)))
  (func (export "t_wh") (param $hwnd i32) (result i32) (call $ctrl_get_wh_packed (local.get $hwnd)))
  ;; WM_PAINT through the native control dispatch, then GetPixel on the
  ;; window's DC: what the WAT rasterizer holds.
  (func (export "t_paint_pixel") (param $hwnd i32) (param $x i32) (param $y i32) (result i32)
    (local $desc i32) (local $hdc i32)
    (drop (call $wnd_send_message (local.get $hwnd) (i32.const 0x000F) (i32.const 0) (i32.const 0)))
    (local.set $hdc (i32.add (local.get $hwnd) (i32.const 0x40000)))
    (local.set $desc (global.get $GDI_BLIT_DST_DESC))
    (if (result i32) (call $gdi_surface_descriptor (local.get $hdc) (local.get $desc))
      (then (call $gdi_raster_get_pixel (local.get $desc)
        (call $gdi_line_map_x (local.get $desc) (local.get $x))
        (call $gdi_line_map_y (local.get $desc) (local.get $y))))
      (else (i32.const -1))))
  ;; What CACA0011 does when the guest method returns: ESP is the context.
  (func (export "t_resume") (param $esp i32) (param $eax i32)
    (i32.store offset=16 (global.get $reg_base) (local.get $esp))
    (i32.store offset=0 (global.get $reg_base) (local.get $eax))
    (call $ole_guest_callback_continue))
  (func (export "t_refcount") (param $this i32) (result i32)
    (load.field DxObject refcount (call $dx_from_this (local.get $this))))
  (func (export "t_type") (param $this i32) (result i32)
    (load.field DxObject type (call $dx_from_this (local.get $this))))
  (func (export "t_site") (param $this i32) (result i32)
    (load.field DxObject misc0 (call $dx_from_this (local.get $this))))
  (func (export "t_ret_thunk") (result i32) (global.get $font_enum_ret_thunk))
`;

// The tests below call the handlers directly, so check the dispatcher too:
// each implemented row must route to its own handler, not the fail-fast alias.
{
  const table = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'api_table.json'), 'utf8'));
  const implemented = [
    'WebBrowserOleObject_DoVerb', 'WebBrowserOleObject_Advise', 'WebBrowserOleObject_Unadvise',
    'WebBrowserOleObject_EnumAdvise', 'IWebBrowser2_Navigate', 'IWebBrowser2_Navigate2',
    'IWebBrowser2_get_LocationURL', 'IWebBrowser2_get_Busy', 'IWebBrowser2_get_Visible',
    'IWebBrowser2_put_Visible', 'IWebBrowser2_get_ReadyState', 'IWebBrowser2_get_Silent',
    'IWebBrowser2_put_Silent', 'WebBrowserInPlaceObject_GetWindow',
    'WebBrowserInPlaceObject_InPlaceDeactivate', 'WebBrowserInPlaceObject_UIDeactivate',
    'WebBrowserInPlaceObject_SetObjectRects', 'WebBrowserViewObject_Draw',
    'WebBrowserViewObject_GetColorSet', 'WebBrowserViewObject_Freeze', 'WebBrowserViewObject_Unfreeze',
    'WebBrowserViewObject_SetAdvise', 'WebBrowserViewObject_GetAdvise', 'WebBrowserViewObject_GetExtent',
  ];
  for (const name of implemented) {
    const row = table.find(e => e.name === name);
    assert(row, `${name} is in api_table.json`);
    assert.strictEqual(row.handler, undefined, `${name} dispatches to $handle_${name}`);
  }
  console.log('PASS  api_table routes every implemented WebBrowser method to its own handler');
}

(async () => {
  let hostCreates = 0;
  const { exports: e, memory } = await bootRenderHarness({
    extraWat, fonts: 'none',
    extraHostOverrides: { com_create_instance: () => { hostCreates++; return 0x80040154; } },
  });
  const exe = fs.readFileSync(path.join(__dirname, 'binaries', 'calc.exe'));
  new Uint8Array(memory.buffer).set(exe, e.get_staging());
  assert(e.load_pe(exe.length), 'fixture PE loads');
  e.init_dx_com_thunks();

  const guid = words => { const p = e.guest_alloc(16) >>> 0; words.forEach((w, i) => e.guest_write32(p + 4 * i, w)); return p; };
  const CLSID_WebBrowser = guid([0x8856F961, 0x11D0340A, 0xC0006BA9, 0xA205D74F]);
  const IID_IOleObject = guid([0x00000112, 0, 0x000000C0, 0x46000000]);
  const IID_IWebBrowser2 = guid([0xD30C1661, 0x11D0CDAF, 0xC0003E8A, 0x6EE2C94F]);
  const IID_IDispatch = guid([0x00020400, 0, 0x000000C0, 0x46000000]);
  const IID_IPersistStreamInit = guid([0x7FD52380, 0x101B4E07, 0x00082DAE, 0x13C72E2B]);
  const IID_IOleControl = guid([0xB196B288, 0x101ABAB4, 0xAA009CB6, 0x071D3400]);
  const IID_IConnectionPointContainer = guid([0xB196B284, 0x101ABAB4, 0xAA009CB6, 0x071D3400]);
  const out = e.guest_alloc(16) >>> 0;
  const stackBase = e.guest_alloc(1024) >>> 0;
  const ESP = stackBase + 768;
  const RET = 0x00401234;
  // A fresh call frame: [ESP] = return address, arguments above it.
  const frame = () => { e.guest_write32(ESP, RET); return ESP; };

  assert.strictEqual(e.t_cocreate(frame(), CLSID_WebBrowser, IID_IOleObject, out) >>> 0, 0,
    'CoCreateInstance(CLSID_WebBrowser, IID_IOleObject) succeeds');
  assert.strictEqual(hostCreates, 0, 'created natively, not through the host');
  assert.strictEqual(e.get_esp() >>> 0, ESP + 24, 'CoCreateInstance pops ret + 5 args');
  const ole = e.guest_read32(out) >>> 0;
  assert(ole, 'an IOleObject comes back');
  assert.strictEqual(e.t_type(ole), 36);
  assert.strictEqual(e.t_refcount(ole), 1, 'one caller-owned reference');

  for (const [iid, name] of [[IID_IWebBrowser2, 'IWebBrowser2'], [IID_IDispatch, 'IDispatch'],
      [IID_IPersistStreamInit, 'IPersistStreamInit'], [IID_IOleControl, 'IOleControl']]) {
    e.guest_write32(out, 0);
    assert.strictEqual(e.t_WebBrowser_QueryInterface(frame(), ole, iid, out) >>> 0, 0, `QI ${name}`);
    assert(e.guest_read32(out) >>> 0, `${name} pointer`);
    assert.strictEqual(e.get_esp() >>> 0, ESP + 16, 'QueryInterface pops ret + 3 args');
    assert.strictEqual(e.t_WebBrowser_Release(frame(), e.guest_read32(out) >>> 0) >>> 0, 1,
      `${name} shares the object's count`);
  }
  e.guest_write32(out, 0xfeedface);
  assert.strictEqual(e.t_WebBrowser_QueryInterface(frame(), ole, IID_IConnectionPointContainer, out) >>> 0,
    0x80004002, 'no events: IConnectionPointContainer is E_NOINTERFACE');
  assert.strictEqual(e.guest_read32(out) >>> 0, 0, 'refused QI clears the output');

  assert.strictEqual(e.t_WebBrowserOleObject_GetMiscStatus(frame(), ole, 1, out) >>> 0, 0);
  assert.strictEqual(e.guest_read32(out) >>> 0, 0x00020191, 'WebBrowser OLEMISC bits incl. SETCLIENTSITEFIRST');
  assert.strictEqual(e.t_WebBrowserOleObject_GetExtent(frame(), ole, 1, out) >>> 0, 0);
  assert.deepStrictEqual([e.guest_read32(out), e.guest_read32(out + 4)], [1323, 529], 'default HIMETRIC extent');
  e.guest_write32(out, 2000); e.guest_write32(out + 4, 1500);
  assert.strictEqual(e.t_WebBrowserOleObject_SetExtent(frame(), ole, 1, out) >>> 0, 0);
  e.guest_write32(out, 0); e.guest_write32(out + 4, 0);
  e.t_WebBrowserOleObject_GetExtent(frame(), ole, 1, out);
  assert.deepStrictEqual([e.guest_read32(out), e.guest_read32(out + 4)], [2000, 1500], 'SetExtent is kept');
  assert.strictEqual(e.t_WebBrowserOleObject_GetUserClassID(frame(), ole, out) >>> 0, 0);
  assert.deepStrictEqual([0, 1, 2, 3].map(i => e.guest_read32(out + 4 * i) >>> 0),
    [0x8856F961, 0x11D0340A, 0xC0006BA9, 0xA205D74F], 'class id is CLSID_WebBrowser');

  // Two guest client sites: vtable [QI, AddRef, Release] at distinct addresses.
  const mkSite = (addref, release) => {
    const vt = e.guest_alloc(12) >>> 0, obj = e.guest_alloc(4) >>> 0;
    e.guest_write32(vt, 0x1); e.guest_write32(vt + 4, addref); e.guest_write32(vt + 8, release);
    e.guest_write32(obj, vt);
    return obj;
  };
  const siteA = mkSite(0x00500100, 0x00500200), siteB = mkSite(0x00500300, 0x00500400);
  // A suspended call leaves EIP at the guest method with [thunk, iface] on
  // the stack directly below the 48-byte context; resuming finishes the API.
  const expectCall = (eip, iface, what) => {
    assert.strictEqual(e.get_eip() >>> 0, eip, what);
    const sp = e.get_esp() >>> 0;
    assert.strictEqual(e.guest_read32(sp) >>> 0, e.t_ret_thunk() >>> 0, `${what}: returns to CACA0011`);
    assert.strictEqual(e.guest_read32(sp + 4) >>> 0, iface, `${what}: this`);
    return sp + 8; // the callee pops its one argument; the thunk sees the context
  };
  const expectDone = (pop, hr, what) => {
    assert.strictEqual(e.get_eip() >>> 0, RET, `${what}: back at the caller`);
    assert.strictEqual(e.get_esp() >>> 0, ESP + pop, `${what}: stdcall pop`);
    assert.strictEqual(e.get_eax() >>> 0, hr, `${what}: result`);
  };

  e.t_WebBrowserOleObject_SetClientSite(frame(), ole, siteA);
  assert.strictEqual(e.t_site(ole), 0, 'site not published before its AddRef returns');
  e.t_resume(expectCall(0x00500100, siteA, 'SetClientSite(A) AddRefs A'), 2);
  expectDone(12, 0, 'SetClientSite(A)');
  assert.strictEqual(e.t_site(ole) >>> 0, siteA, 'A published');

  e.guest_write32(out, 0);
  e.t_WebBrowserOleObject_GetClientSite(frame(), ole, out);
  e.t_resume(expectCall(0x00500100, siteA, 'GetClientSite AddRefs A for the caller'), 3);
  expectDone(12, 0, 'GetClientSite');
  assert.strictEqual(e.guest_read32(out) >>> 0, siteA, 'GetClientSite returns A');

  e.t_WebBrowserOleObject_SetClientSite(frame(), ole, siteB);
  e.t_resume(expectCall(0x00500300, siteB, 'SetClientSite(B) AddRefs B first'), 1);
  assert.strictEqual(e.t_site(ole) >>> 0, siteB, 'B published before A is released');
  e.t_resume(expectCall(0x00500200, siteA, 'then Releases A'), 0);
  expectDone(12, 0, 'SetClientSite(B)');

  e.t_WebBrowserOleObject_SetClientSite(frame(), ole, 0);
  assert.strictEqual(e.t_site(ole), 0, 'SetClientSite(NULL) drops the site immediately');
  e.t_resume(expectCall(0x00500400, siteB, 'SetClientSite(NULL) Releases B'), 0);
  expectDone(12, 0, 'SetClientSite(NULL)');

  e.guest_write32(out, 0xfeedface);
  assert.strictEqual(e.t_WebBrowserOleObject_GetClientSite(frame(), ole, out) >>> 0, 0);
  assert.strictEqual(e.guest_read32(out) >>> 0, 0, 'no site: S_OK with NULL');

  // Final Release while holding a site gives the site reference back.
  e.t_WebBrowserOleObject_SetClientSite(frame(), ole, siteA);
  e.t_resume(expectCall(0x00500100, siteA, 'AddRef A again'), 2);
  expectDone(12, 0, 'SetClientSite(A) again');
  e.t_WebBrowser_Release(frame(), ole);
  e.t_resume(expectCall(0x00500200, siteA, 'final Release Releases A'), 1);
  expectDone(8, 0, 'final Release');

  console.log('PASS  CLSID_WebBrowser blank control: interfaces, extent/status, client-site AddRef/Release ordering');

  // ---- guest objects with as many vtable slots as needed ----
  // Slot i of an object made with base B is the address B + 0x10*i.
  const mkObj = (base, slots) => {
    const vt = e.guest_alloc(4 * slots) >>> 0, obj = e.guest_alloc(4) >>> 0;
    for (let i = 0; i < slots; i++) e.guest_write32(vt + 4 * i, base + 0x10 * i);
    e.guest_write32(obj, vt);
    return obj;
  };
  const slot = (base, i) => base + 0x10 * i;
  // A suspended callback with n arguments counting this: [thunk, this, args...]
  // below the context; returns the ESP the callee leaves (the context).
  const expectCallN = (eip, iface, n, what) => {
    assert.strictEqual(e.get_eip() >>> 0, eip, what);
    const sp = e.get_esp() >>> 0;
    assert.strictEqual(e.guest_read32(sp) >>> 0, e.t_ret_thunk() >>> 0, `${what}: returns to CACA0011`);
    assert.strictEqual(e.guest_read32(sp + 4) >>> 0, iface, `${what}: this`);
    const args = Array.from({ length: n - 1 }, (_, i) => e.guest_read32(sp + 8 + 4 * i) >>> 0);
    return { ctx: sp + 4 * (n + 1), args };
  };
  const create = () => {
    assert.strictEqual(e.t_cocreate(frame(), CLSID_WebBrowser, IID_IOleObject, out) >>> 0, 0);
    return e.guest_read32(out) >>> 0;
  };
  const qi = (obj, iid) => {
    e.guest_write32(out, 0);
    assert.strictEqual(e.t_WebBrowser_QueryInterface(frame(), obj, iid, out) >>> 0, 0);
    const p = e.guest_read32(out) >>> 0;
    e.t_WebBrowser_Release(frame(), p);
    return p;
  };

  // ---- Advise / Unadvise / EnumAdvise / OnClose / final Release ----
  {
    const SINK_A = 0x00600000, SINK_B = 0x00610000;
    const sinkA = mkObj(SINK_A, 8), sinkB = mkObj(SINK_B, 8);
    const obj = create();
    const cookie = e.guest_alloc(4) >>> 0;
    e.t_WebBrowserOleObject_Advise(frame(), obj, sinkA, cookie);
    let c = expectCallN(slot(SINK_A, 1), sinkA, 1, 'Advise AddRefs the sink');
    assert.strictEqual(e.guest_read32(cookie) >>> 0, 0, 'no cookie before the AddRef returns');
    e.t_resume(c.ctx, 2);
    expectDone(16, 0, 'Advise(A)');
    const cookieA = e.guest_read32(cookie) >>> 0;
    assert(cookieA, 'Advise returns a non-zero connection');
    e.t_WebBrowserOleObject_Advise(frame(), obj, sinkB, cookie);
    e.t_resume(expectCallN(slot(SINK_B, 1), sinkB, 1, 'Advise AddRefs B').ctx, 2);
    expectDone(16, 0, 'Advise(B)');
    const cookieB = e.guest_read32(cookie) >>> 0;
    assert(cookieB && cookieB !== cookieA, 'distinct connections');

    assert.strictEqual(e.t_WebBrowserOleObject_Unadvise(frame(), obj, 0x777) >>> 0, 0x80040004,
      'unknown connection: OLE_E_NOCONNECTION');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 12, 'Unadvise pops ret + 2 args');
    e.t_WebBrowserOleObject_Unadvise(frame(), obj, cookieA);
    e.t_resume(expectCallN(slot(SINK_A, 2), sinkA, 1, 'Unadvise Releases A').ctx, 1);
    expectDone(12, 0, 'Unadvise(A)');
    assert.strictEqual(e.t_WebBrowserOleObject_Unadvise(frame(), obj, cookieA) >>> 0, 0x80040004,
      'a connection goes once');

    e.guest_write32(out, 0);
    e.t_WebBrowserOleObject_EnumAdvise(frame(), obj, out);
    e.t_resume(expectCallN(slot(SINK_B, 1), sinkB, 1, 'EnumAdvise snapshot AddRefs B').ctx, 3);
    expectDone(12, 0, 'EnumAdvise');
    assert(e.guest_read32(out) >>> 0, 'an IEnumSTATDATA');

    e.t_WebBrowserOleObject_Close(frame(), obj, 1);
    e.t_resume(expectCallN(slot(SINK_B, 7), sinkB, 1, 'Close sends OnClose to B').ctx, 0);
    expectDone(12, 0, 'Close');

    e.t_WebBrowser_Release(frame(), obj);
    e.t_resume(expectCallN(slot(SINK_B, 2), sinkB, 1, 'final Release Releases the held sink').ctx, 0);
    expectDone(8, 0, 'final Release with a sink');
  }
  console.log('PASS  Advise holds guest sinks: cookie + AddRef, Unadvise Release / OLE_E_NOCONNECTION, EnumAdvise, OnClose, final Release');

  // ---- DoVerb in-place activation into a real child window ----
  {
    const SITE = 0x00700000, IPS = 0x00710000, FRAME = 0x00720000, UIW = 0x00730000;
    const site = mkObj(SITE, 3), ips = mkObj(IPS, 15), frm = mkObj(FRAME, 3), uiw = mkObj(UIW, 3);
    const parent = e.t_make_parent();
    const obj = create();
    e.t_WebBrowserOleObject_SetClientSite(frame(), obj, site);
    e.t_resume(expectCallN(slot(SITE, 1), site, 1, 'SetClientSite AddRef').ctx, 1);
    expectDone(12, 0, 'SetClientSite');

    const doVerb = (verb, rect) => {
      frame();
      e.guest_write32(ESP + 24, parent);
      e.guest_write32(ESP + 28, rect);
      e.t_WebBrowserOleObject_DoVerb(ESP, obj, verb, 0, 0, 0);
    };
    const activate = (verb, uiActivate) => {
      const verbRect = e.guest_alloc(16) >>> 0;
      [1, 2, 3, 4].forEach((v, i) => e.guest_write32(verbRect + 4 * i, v));
      doVerb(verb, verbRect);
      let c = expectCallN(slot(SITE, 0), site, 3, 'QueryInterface the client site');
      assert.deepStrictEqual([0, 1, 2, 3].map(i => e.guest_read32(c.args[0] + 4 * i) >>> 0),
        [0x00000119, 0, 0x000000C0, 0x46000000], 'for IID_IOleInPlaceSite');
      e.guest_write32(c.args[1], ips);
      e.t_resume(c.ctx, 0);
      e.t_resume(expectCallN(slot(IPS, 5), ips, 1, 'CanInPlaceActivate').ctx, 0);
      c = expectCallN(slot(IPS, 3), ips, 2, 'IOleWindow::GetWindow');
      e.guest_write32(c.args[0], parent);
      e.t_resume(c.ctx, 0);
      e.t_resume(expectCallN(slot(IPS, 6), ips, 1, 'OnInPlaceActivate').ctx, 0);
      c = expectCallN(slot(IPS, 8), ips, 6, 'GetWindowContext');
      const [pFrame, pDoc, pPos, pClip, pInfo] = c.args;
      assert.strictEqual(e.guest_read32(pInfo) >>> 0, 20, 'OLEINPLACEFRAMEINFO.cb');
      e.guest_write32(pFrame, frm);
      e.guest_write32(pDoc, uiw);
      [10, 20, 110, 80].forEach((v, i) => e.guest_write32(pPos + 4 * i, v));
      [0, 0, 200, 150].forEach((v, i) => e.guest_write32(pClip + 4 * i, v));
      e.t_resume(c.ctx, 0);
      e.t_resume(expectCallN(slot(FRAME, 2), frm, 1, 'frame released').ctx, 0);
      e.t_resume(expectCallN(slot(UIW, 2), uiw, 1, 'UI window released').ctx, 0);
      if (uiActivate) e.t_resume(expectCallN(slot(IPS, 7), ips, 1, 'OnUIActivate').ctx, 0);
      expectDone(32, 0, `DoVerb(${verb})`);
    };

    activate(-5, false);
    const view = e.t_view(obj) >>> 0;
    assert(view && e.t_wnd_live(view), 'DoVerb(INPLACEACTIVATE) made a window');
    assert.strictEqual(e.t_wnd_parent(view) >>> 0, parent, 'a child of the site\'s window');
    assert.strictEqual(e.t_ctrl_class(view), 36, 'the WebBrowser view class');
    assert.strictEqual(e.t_xy(view) >>> 0, (20 << 16) | 10, 'at the position rectangle');
    assert.strictEqual(e.t_wh(view) >>> 0, (60 << 16) | 100, 'its size');
    assert.strictEqual(e.t_wnd_style(view) & 0x50000000, 0x50000000, 'WS_CHILD | WS_VISIBLE');
    assert.strictEqual(e.t_paint_pixel(view, 3, 3) & 0xFFFFFF, 0xFFFFFF, 'the blank view paints COLOR_WINDOW');

    const ipo = qi(obj, guid([0x00000113, 0, 0x000000C0, 0x46000000]));
    assert(ipo, 'IOleInPlaceObject');
    assert.strictEqual(qi(obj, guid([0x00000114, 0, 0x000000C0, 0x46000000])) >>> 0, ipo, 'IOleWindow is the same');
    e.guest_write32(out, 0);
    assert.strictEqual(e.t_WebBrowserInPlaceObject_GetWindow(frame(), ipo, out) >>> 0, 0);
    assert.strictEqual(e.guest_read32(out) >>> 0, view, 'GetWindow is the view');
    const moved = e.guest_alloc(16) >>> 0;
    [5, 6, 55, 46].forEach((v, i) => e.guest_write32(moved + 4 * i, v));
    assert.strictEqual(e.t_WebBrowserInPlaceObject_SetObjectRects(frame(), ipo, moved, 0) >>> 0, 0);
    assert.strictEqual(e.get_esp() >>> 0, ESP + 16, 'SetObjectRects pops ret + 3 args');
    assert.strictEqual(e.t_xy(view) >>> 0, (6 << 16) | 5, 'SetObjectRects moves the view');
    assert.strictEqual(e.t_wh(view) >>> 0, (40 << 16) | 50, 'and sizes it');

    doVerb(-5, 0);
    expectDone(32, 0, 'DoVerb while already active');
    doVerb(-3, 0);
    expectDone(32, 0, 'DoVerb(HIDE)');
    assert.strictEqual(e.t_wnd_style(view) & 0x10000000, 0, 'HIDE hides the view');
    doVerb(-2, 0);
    expectDone(32, 0x80004001, 'DoVerb(OPEN) is E_NOTIMPL');

    e.t_WebBrowserInPlaceObject_InPlaceDeactivate(frame(), ipo);
    e.t_resume(expectCallN(slot(IPS, 11), ips, 1, 'OnInPlaceDeactivate').ctx, 0);
    e.t_resume(expectCallN(slot(IPS, 2), ips, 1, 'in-place site released').ctx, 0);
    expectDone(8, 0, 'InPlaceDeactivate');
    assert(!e.t_wnd_live(view), 'the view is destroyed');
    assert.strictEqual(e.t_view(obj), 0);
    e.guest_write32(out, 0xfeed);
    assert.strictEqual(e.t_WebBrowserInPlaceObject_GetWindow(frame(), ipo, out) >>> 0, 0x80004005,
      'no window: E_FAIL');

    // UI activation; UIDeactivate undoes only that, and doing it again is a
    // no-op; a second UI verb UI-activates the still-active control.
    activate(-4, true);
    const view2 = e.t_view(obj) >>> 0;
    assert(view2 && view2 !== view && e.t_wnd_live(view2), 'a new view');
    e.t_WebBrowserInPlaceObject_UIDeactivate(frame(), ipo);
    let u = expectCallN(slot(IPS, 10), ips, 2, 'UIDeactivate: OnUIDeactivate');
    assert.strictEqual(u.args[0], 0, 'fUndoable = FALSE');
    e.t_resume(u.ctx, 0);
    expectDone(8, 0, 'UIDeactivate');
    assert(e.t_wnd_live(view2), 'still in-place active: the view stays');
    e.t_WebBrowserInPlaceObject_UIDeactivate(frame(), ipo);
    expectDone(8, 0, 'UIDeactivate when not UI active');
    doVerb(-1, 0);
    e.t_resume(expectCallN(slot(IPS, 7), ips, 1, 'SHOW on an active control: OnUIActivate').ctx, 0);
    expectDone(32, 0, 'DoVerb(SHOW) while in-place active');
    // Close undoes all of it before OnClose.
    e.t_WebBrowserOleObject_Close(frame(), obj, 1);
    let c = expectCallN(slot(IPS, 10), ips, 2, 'Close: OnUIDeactivate');
    assert.strictEqual(c.args[0], 0, 'fUndoable = FALSE');
    e.t_resume(c.ctx, 0);
    e.t_resume(expectCallN(slot(IPS, 11), ips, 1, 'Close: OnInPlaceDeactivate').ctx, 0);
    e.t_resume(expectCallN(slot(IPS, 2), ips, 1, 'Close: in-place site released').ctx, 0);
    expectDone(12, 0, 'Close');
    assert(!e.t_wnd_live(view2), 'Close destroyed the view');

    // A site that refuses CanInPlaceActivate gets its reference back.
    doVerb(-5, 0);
    c = expectCallN(slot(SITE, 0), site, 3, 'QI again');
    e.guest_write32(c.args[1], ips);
    e.t_resume(c.ctx, 0);
    e.t_resume(expectCallN(slot(IPS, 5), ips, 1, 'CanInPlaceActivate').ctx, 1);
    e.t_resume(expectCallN(slot(IPS, 2), ips, 1, 'refused site released').ctx, 0);
    expectDone(32, 0x80004005, 'S_FALSE from CanInPlaceActivate: E_FAIL');
    assert.strictEqual(e.t_view(obj), 0, 'no view');

    // Active at the final Release: the view goes, the in-place site and the
    // client site are released.
    activate(-5, false);
    const view3 = e.t_view(obj) >>> 0;
    e.t_WebBrowser_Release(frame(), obj);
    assert(!e.t_wnd_live(view3), 'final Release destroys the view');
    e.t_resume(expectCallN(slot(IPS, 2), ips, 1, 'final Release: in-place site').ctx, 0);
    e.t_resume(expectCallN(slot(SITE, 2), site, 1, 'final Release: client site').ctx, 0);
    expectDone(8, 0, 'final Release while active');
  }
  console.log('PASS  DoVerb in-place activation: IOleInPlaceSite sequence, child view at the context rect, SetObjectRects, HIDE, deactivation, Close, refusal, teardown');

  // ---- IViewObject2: the advise sink, the picture and its extent ----
  // An ATL host QIs IViewObjectEx, IViewObject2 then IViewObject and calls
  // SetAdvise through the last without checking it (AOL Instant Messenger
  // 4.8's ticker jumped through NULL when none was answered).
  {
    const VS_A = 0x00800000, VS_B = 0x00810000;
    const vsA = mkObj(VS_A, 8), vsB = mkObj(VS_B, 8);
    const obj = create();
    const vo = qi(obj, guid([0x0000010D, 0, 0x000000C0, 0x46000000]));
    assert(vo, 'IViewObject');
    assert.strictEqual(qi(obj, guid([0x00000127, 0, 0x000000C0, 0x46000000])) >>> 0, vo, 'IViewObject2 is the same');
    e.guest_write32(out, 0xfeedface);
    assert.strictEqual(e.t_WebBrowser_QueryInterface(frame(), obj,
      guid([0x3AF24292, 0x11CE0C96, 0xAA00CFA0, 0xB80A6000]), out) >>> 0, 0x80004002, 'no IViewObjectEx');

    e.t_WebBrowserViewObject_SetAdvise(frame(), vo, 1, 0, vsA);
    e.t_resume(expectCallN(slot(VS_A, 1), vsA, 1, 'SetAdvise AddRefs the sink').ctx, 2);
    expectDone(20, 0, 'SetAdvise(A)');
    const pAsp = e.guest_alloc(12) >>> 0;
    e.t_WebBrowserViewObject_GetAdvise(frame(), vo, pAsp, pAsp + 4, pAsp + 8);
    e.t_resume(expectCallN(slot(VS_A, 1), vsA, 1, 'GetAdvise AddRefs for the caller').ctx, 3);
    expectDone(20, 0, 'GetAdvise');
    assert.deepStrictEqual([0, 4, 8].map(o => e.guest_read32(pAsp + o) >>> 0), [1, 0, vsA], 'aspects, advf, sink');
    e.t_WebBrowserViewObject_SetAdvise(frame(), vo, 1, 2, vsB);
    e.t_resume(expectCallN(slot(VS_B, 1), vsB, 1, 'SetAdvise(B) AddRefs B').ctx, 1);
    e.t_resume(expectCallN(slot(VS_A, 2), vsA, 1, 'then Releases A').ctx, 0);
    expectDone(20, 0, 'SetAdvise(B)');
    e.t_WebBrowserViewObject_GetAdvise(frame(), vo, pAsp, pAsp + 4, 0);
    expectDone(20, 0, 'GetAdvise without a sink pointer');
    assert.strictEqual(e.guest_read32(pAsp + 4), 2, 'advf kept');

    const sz = e.guest_alloc(8) >>> 0;
    assert.strictEqual(e.t_WebBrowserViewObject_GetExtent(frame(), vo, 1, -1, 0, sz) >>> 0, 0);
    assert.strictEqual(e.get_esp() >>> 0, ESP + 24, 'GetExtent pops ret + 5 args');
    assert.deepStrictEqual([e.guest_read32(sz), e.guest_read32(sz + 4)], [1323, 529], 'the HIMETRIC extent');
    assert.strictEqual(e.t_WebBrowserViewObject_GetExtent(frame(), vo, 4, -1, 0, sz) >>> 0, 0x8004006B,
      'another aspect: DV_E_DVASPECT');
    frame();
    e.guest_write32(ESP + 28, out);
    e.guest_write32(out, 0xfeed);
    assert.strictEqual(e.t_WebBrowserViewObject_GetColorSet(ESP, vo, 1, -1, 0, 0) >>> 0, 1, 'GetColorSet: S_FALSE');
    assert.strictEqual(e.guest_read32(out), 0, 'with no color set');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 32);
    assert.strictEqual(e.t_WebBrowserViewObject_Freeze(frame(), vo, 1, -1, 0, out) >>> 0, 0x80004001, 'Freeze: E_NOTIMPL');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 24);
    assert.strictEqual(e.t_WebBrowserViewObject_Unfreeze(frame(), vo, 0) >>> 0, 0x80004001, 'Unfreeze: E_NOTIMPL');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 12);

    // Draw onto a container window's DC, over the bounds given.
    const parent = e.t_make_parent();
    const hdc = parent + 0x40000;
    const bounds = e.guest_alloc(16) >>> 0;
    [20, 30, 60, 70].forEach((v, i) => e.guest_write32(bounds + 4 * i, v));
    assert.notStrictEqual(e.t_pixel(hdc, 40, 50) & 0xFFFFFF, 0xFFFFFF, 'not white before Draw');
    frame();
    e.guest_write32(ESP + 28, hdc);
    e.guest_write32(ESP + 32, bounds);
    assert.strictEqual(e.t_WebBrowserViewObject_Draw(ESP, vo, 1, -1, 0, 0) >>> 0, 0, 'Draw');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 48, 'Draw pops ret + 11 args');
    assert.strictEqual(e.t_pixel(hdc, 40, 50) & 0xFFFFFF, 0xFFFFFF, 'Draw fills the bounds with COLOR_WINDOW');
    assert.notStrictEqual(e.t_pixel(hdc, 10, 10) & 0xFFFFFF, 0xFFFFFF, 'and only the bounds');
    frame();
    e.guest_write32(ESP + 28, hdc);
    e.guest_write32(ESP + 32, bounds);
    assert.strictEqual(e.t_WebBrowserViewObject_Draw(ESP, vo, 4, -1, 0, 0) >>> 0, 0x8004006B, 'Draw(ICON): DV_E_DVASPECT');

    e.t_WebBrowser_Release(frame(), obj);
    e.t_resume(expectCallN(slot(VS_B, 2), vsB, 1, 'final Release Releases the view sink').ctx, 0);
    expectDone(8, 0, 'final Release with a view sink');
  }
  console.log('PASS  IViewObject2: SetAdvise/GetAdvise ownership, GetExtent, GetColorSet, Freeze, Draw, final Release');

  // ---- IWebBrowser2 properties and navigation ----
  {
    const obj = create();
    const wb = qi(obj, IID_IWebBrowser2);
    const b = e.guest_alloc(4) >>> 0;
    const bool = (fn) => { e.guest_write32(b, 0x12345678); assert.strictEqual(fn(frame(), wb, b) >>> 0, 0);
      assert.strictEqual(e.get_esp() >>> 0, ESP + 12, 'property get pops ret + 2 args');
      return e.guest_read32(b) & 0xFFFF; };
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Silent), 0, 'Silent starts VARIANT_FALSE');
    assert.strictEqual(e.t_IWebBrowser2_put_Silent(frame(), wb, 0xFFFF) >>> 0, 0);
    assert.strictEqual(e.get_esp() >>> 0, ESP + 12, 'property put pops ret + 2 args');
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Silent), 0xFFFF, 'put_Silent(VARIANT_TRUE) is kept');
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Visible), 0xFFFF, 'Visible starts VARIANT_TRUE');
    e.t_IWebBrowser2_put_Visible(frame(), wb, 0);
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Visible), 0, 'put_Visible(FALSE) is kept');
    e.t_IWebBrowser2_put_Visible(frame(), wb, 0xFFFFFFFF);
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Visible), 0xFFFF);
    assert.strictEqual(bool(e.t_IWebBrowser2_get_Busy), 0, 'never busy');
    e.t_IWebBrowser2_get_ReadyState(frame(), wb, b);
    assert.strictEqual(e.guest_read32(b), 0, 'READYSTATE_UNINITIALIZED before navigation');
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    let bstr = e.guest_read32(b) >>> 0;
    assert(bstr && e.guest_read32(bstr - 4) === 0, 'LocationURL is "" before navigation');

    const mkBstr = str => {
      const p = e.guest_alloc(str.length * 2 + 6) >>> 0;
      e.guest_write32(p, str.length * 2);
      for (let i = 0; i <= str.length; i++) {
        const ch = i < str.length ? str.charCodeAt(i) : 0;
        const w = e.guest_read32(p + 4 + 2 * i) >>> 0;
        e.guest_write32(p + 4 + 2 * i, (w & 0xFFFF0000) | ch);
      }
      return p + 4;
    };
    const readBstr = p => {
      const n = e.guest_read32(p - 4) >>> 1;
      return String.fromCharCode(...Array.from({ length: n }, (_, i) =>
        (e.guest_read32(p + 2 * (i & ~1)) >>> ((i & 1) * 16)) & 0xFFFF));
    };
    const url = 'file:///C:/WINDOWS/TEMP/aim1.htm';
    const variant = e.guest_alloc(16) >>> 0;
    e.guest_write32(variant, 8);            // VT_BSTR
    e.guest_write32(variant + 8, mkBstr(url));
    const empty = e.guest_alloc(16) >>> 0;   // VT_EMPTY
    frame();
    e.guest_write32(ESP + 24, empty);        // Headers, the sixth argument
    assert.strictEqual(e.t_IWebBrowser2_Navigate2(ESP, wb, variant, empty, empty, empty) >>> 0, 0, 'Navigate2');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 28, 'Navigate2 pops ret + 6 args');
    e.t_IWebBrowser2_get_ReadyState(frame(), wb, b);
    assert.strictEqual(e.guest_read32(b), 4, 'READYSTATE_COMPLETE after Navigate2');
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    bstr = e.guest_read32(b) >>> 0;
    assert.strictEqual(readBstr(bstr), url, 'LocationURL is the navigated URL');

    const byref = e.guest_alloc(16) >>> 0;   // VT_BYREF | VT_VARIANT -> VT_BSTR
    const url2 = 'about:blank';
    e.guest_write32(variant + 8, mkBstr(url2));
    e.guest_write32(byref, 0x400C);
    e.guest_write32(byref + 8, variant);
    assert.strictEqual(e.t_IWebBrowser2_Navigate2(frame(), wb, byref, 0, 0, 0) >>> 0, 0, 'VT_BYREF|VT_VARIANT');
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    assert.strictEqual(readBstr(e.guest_read32(b) >>> 0), url2);
    const byrefBstr = e.guest_alloc(16) >>> 0; // VT_BYREF | VT_BSTR
    const slotPtr = e.guest_alloc(4) >>> 0;
    e.guest_write32(slotPtr, mkBstr('about:home'));
    e.guest_write32(byrefBstr, 0x4008);
    e.guest_write32(byrefBstr + 8, slotPtr);
    assert.strictEqual(e.t_IWebBrowser2_Navigate2(frame(), wb, byrefBstr, 0, 0, 0) >>> 0, 0, 'VT_BYREF|VT_BSTR');
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    assert.strictEqual(readBstr(e.guest_read32(b) >>> 0), 'about:home');
    // A plain wide string (a wrong length prefix) is read to its NUL.
    const plain = mkBstr('res://x');
    e.guest_write32(plain - 4, 0x7FFF);
    assert.strictEqual(e.t_IWebBrowser2_Navigate(frame(), wb, plain, 0, 0, 0) >>> 0, 0);
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    assert.strictEqual(readBstr(e.guest_read32(b) >>> 0), 'res://x', 'URL read to its NUL');
    const i4 = e.guest_alloc(16) >>> 0;
    e.guest_write32(i4, 3);                 // VT_I4
    assert.strictEqual(e.t_IWebBrowser2_Navigate2(frame(), wb, i4, 0, 0, 0) >>> 0, 0x80070057,
      'a URL that is not a string: E_INVALIDARG');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 28);
    assert.strictEqual(e.t_IWebBrowser2_Navigate(frame(), wb, mkBstr('http://example.com/'), 0, 0, 0) >>> 0, 0, 'Navigate');
    assert.strictEqual(e.get_esp() >>> 0, ESP + 28, 'Navigate pops ret + 6 args');
    e.t_IWebBrowser2_get_LocationURL(frame(), wb, b);
    assert.strictEqual(readBstr(e.guest_read32(b) >>> 0), 'http://example.com/');
    e.t_WebBrowser_Release(frame(), obj);
    expectDone(8, 0, 'final Release, nothing held');
  }
  console.log('PASS  IWebBrowser2: Silent/Visible/Busy/ReadyState, Navigate/Navigate2 record LocationURL and complete');
})().catch(error => {
  console.error(error && error.stack || error);
  process.exit(1);
});
