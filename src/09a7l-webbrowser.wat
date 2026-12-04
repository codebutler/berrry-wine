  ;; CLSID_WebBrowser {8856F961-340A-11D0-A96B-00C04FD705A2}: a WebBrowser
  ;; control with no HTML engine behind it.
  ;;
  ;; The Game Maker 7/8 runner (Delphi) puts a TWebBrowser ("SplashWeb") on its
  ;; TSplashForm, so every Game Maker game creates one while its forms stream
  ;; in, whether or not it ever shows an HTML splash. TOleControl.Create
  ;; CoCreateInstance's IOleObject, asks GetMiscStatus, calls SetClientSite
  ;; when OLEMISC_SETCLIENTSITEFIRST is set, takes IWebBrowser2 and
  ;; IPersistStreamInit, sizes itself through GetExtent, and on destruction
  ;; Close's and clears the site. Without the class the activation fails and
  ;; the runner dies with EOleSysError before the game loads (Spelunky
  ;; Classic, docs/re-notes/spelunky-classic.md).
  ;;
  ;; AOL Instant Messenger 4.8's buddy-list news ticker (wndutils.dll) goes
  ;; further: it Advises the object, in-place activates it with DoVerb
  ;; (OLEIVERB_INPLACEACTIVATE), sets IWebBrowser2::Visible and Navigate2s to a
  ;; local .htm file, then Unadvises, Closes and releases it.
  ;;
  ;; What this object is: one DxObject (type 36) behind six interfaces --
  ;; IOleObject (also IUnknown), IPersistStreamInit (also IPersist),
  ;; IOleControl, IWebBrowser2 (also IWebBrowserApp, IWebBrowser, IDispatch),
  ;; IOleInPlaceObject (also IOleWindow) and IViewObject2 (also IViewObject)
  ;; -- sharing the object's reference count. The DxObject holds the client site (misc0, one owned reference)
  ;; and a guest-heap state block (misc1, layout below). The object owns
  ;; references on its client site, on every advise sink, on the
  ;; IViewObject::SetAdvise sink and, while in-place active, on the
  ;; container's IOleInPlaceSite, and gives each back through
  ;; the OLE guest-callback transaction (09a7b-ole.wat, operations 2, 5, 6,
  ;; 8, 39 and 40).
  ;;
  ;; What it does NOT do: it has no HTML engine. Navigate/Navigate2 record the
  ;; URL and report the navigation complete (READYSTATE_COMPLETE), but nothing
  ;; is fetched, parsed or drawn -- the in-place window ("Shell Embedding")
  ;; stays a blank COLOR_WINDOW rectangle whatever was navigated to. It fires
  ;; no DWebBrowserEvents2: IConnectionPointContainer is not exposed, and
  ;; Delphi's InterfaceConnect treats E_NOINTERFACE as "no events". UI
  ;; activation tells the site OnUIActivate but negotiates no menus, toolbars
  ;; or border space with the frame (a blank document has none to merge).
  ;; IPersistStreamInit::Load of stored ControlData, IDispatch and the rest of
  ;; IWebBrowser2 stay crash_unimplemented.
  ;;
  ;; State block (guest heap, $WEBBROWSER_STATE_SIZE bytes, misc1):
  ;;   +0   view hwnd (the in-place window), 0 when there is none
  ;;   +4   held IOleInPlaceSite while in-place active, else 0
  ;;   +8   flags: 1 Silent, 2 Visible, 4 UI active, 8 transaction running
  ;;   +12  READYSTATE
  ;;   +16  LocationURL BSTR (owned), 0 before any navigation
  ;;   +20  HIMETRIC extent cx, +24 cy
  ;;   +28  parent hwnd (IOleWindow::GetWindow out-parameter)
  ;;   +32  position RECT, +48 clip RECT (GetWindowContext out-parameters)
  ;;   +64  OLEINPLACEFRAMEINFO (20 bytes, cb = 20)
  ;;   +84  IID scratch for the in-place-site QueryInterface
  ;;   +100 QueryInterface out-parameter
  ;;   +104 IOleInPlaceFrame out, +108 IOleInPlaceUIWindow out
  ;;   +112 in-place site acquired by QueryInterface, not yet published
  ;;   +116 DoVerb's own hwndParent (fallback when GetWindow fails)
  ;;   +120 IViewObject::SetAdvise sink (owned), +124 its aspects, +128 advf
  ;;   +148 advise entries, +152 count, +156 capacity, +160 next connection
  ;; The advise fields sit at exactly the offsets the static OLE handler keeps
  ;; them at (09a7b-ole.wat: $ole_static_advise_reserve/_commit/_find_advise/
  ;; _unadvise, $ole_static_guest_notify_*, $ole_static_final_guest_advise_next,
  ;; $ole_create_advise_enum all read only root+148..+163), so the state block
  ;; is passed to them as `root` and one advise holder serves both objects.
  (global $WEBBROWSER_OLEOBJ_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_PSI_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_OLECTL_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_WB2_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_IPO_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_VO_VTBL (mut i32) (i32.const 0))
  (global $WEBBROWSER_STATE_SIZE i32 (i32.const 164))
  ;; The native control class of the in-place window (09c3-controls.wat).
  (global $WEBBROWSER_VIEW_CLASS i32 (i32.const 36))

  (func $webbrowser_init_vtables
    (if (i32.eqz (global.get $WEBBROWSER_OLEOBJ_VTBL))
      (then
        (global.set $WEBBROWSER_OLEOBJ_VTBL
          (call $init_com_vtable (global.get $API_ID_WebBrowserOleObject_BASE) (i32.const 24)))
        (global.set $WEBBROWSER_PSI_VTBL
          (call $init_com_vtable (global.get $API_ID_WebBrowserPersistStreamInit_BASE) (i32.const 9)))
        (global.set $WEBBROWSER_OLECTL_VTBL
          (call $init_com_vtable (global.get $API_ID_WebBrowserOleControl_BASE) (i32.const 7)))
        (global.set $WEBBROWSER_WB2_VTBL
          (call $init_com_vtable (global.get $API_ID_IWebBrowser2_BASE) (i32.const 71)))
        (global.set $WEBBROWSER_IPO_VTBL
          (call $init_com_vtable (global.get $API_ID_WebBrowserInPlaceObject_BASE) (i32.const 9)))
        (global.set $WEBBROWSER_VO_VTBL
          (call $init_com_vtable (global.get $API_ID_WebBrowserViewObject_BASE) (i32.const 10))))))

  ;; One factory-owned reference on the IOleObject identity; the caller
  ;; queries the requested interface and drops this reference.
  (func $webbrowser_create (result i32)
    (local $obj i32) (local $entry i32) (local $state i32)
    (call $webbrowser_init_vtables)
    (local.set $state (call $heap_alloc (global.get $WEBBROWSER_STATE_SIZE)))
    (if (i32.eqz (local.get $state)) (then (return (i32.const 0))))
    (call $zero_memory (call $g2w (local.get $state)) (global.get $WEBBROWSER_STATE_SIZE))
    (local.set $obj (call $dx_create_com_obj (i32.const 36) (global.get $WEBBROWSER_OLEOBJ_VTBL)))
    (if (i32.eqz (local.get $obj))
      (then (call $heap_free (local.get $state)) (return (i32.const 0))))
    (local.set $entry (call $dx_from_this (local.get $obj)))
    (store.field DxObject misc0 (local.get $entry) (i32.const 0))
    (store.field DxObject misc1 (local.get $entry) (local.get $state))
    (store.field DxObject misc2 (local.get $entry) (i32.const 0))
    (store.field DxObject flags (local.get $entry) (i32.const 0))
    ;; A new control is Visible (VARIANT_TRUE) and not Silent.
    (call $gs32 (i32.add (local.get $state) (i32.const 8)) (i32.const 2))
    ;; The initial HIMETRIC extent Wine's shdocvw gives a new control
    ;; (about 50 x 20 mm); the host replaces it through SetExtent.
    (call $gs32 (i32.add (local.get $state) (i32.const 20)) (i32.const 1323))
    (call $gs32 (i32.add (local.get $state) (i32.const 24)) (i32.const 529))
    (local.get $obj))

  (func $webbrowser_state (param $this i32) (result i32)
    (if (i32.eqz (local.get $this)) (then (return (i32.const 0))))
    (load.field DxObject misc1 (call $dx_from_this (local.get $this))))

  (func $webbrowser_flag (param $state i32) (param $bit i32) (result i32)
    (i32.ne (i32.and (call $gl32 (i32.add (local.get $state) (i32.const 8))) (local.get $bit))
      (i32.const 0)))

  (func $webbrowser_set_flag (param $state i32) (param $bit i32) (param $on i32)
    (local $flags i32)
    (local.set $flags (call $gl32 (i32.add (local.get $state) (i32.const 8))))
    (call $gs32 (i32.add (local.get $state) (i32.const 8))
      (if (result i32) (local.get $on)
        (then (i32.or (local.get $flags) (local.get $bit)))
        (else (i32.and (local.get $flags) (i32.xor (local.get $bit) (i32.const -1)))))))

  ;; Everything the state block owns besides guest references: the advise
  ;; entry array, the URL and the block itself.
  (func $webbrowser_state_free (param $state i32)
    (local $p i32)
    (local.set $p (call $gl32 (i32.add (local.get $state) (i32.const 148))))
    (if (local.get $p) (then (call $heap_free (local.get $p))))
    (local.set $p (call $gl32 (i32.add (local.get $state) (i32.const 16))))
    (if (local.get $p) (then (call $heap_free (i32.sub (local.get $p) (i32.const 4)))))
    (call $heap_free (local.get $state)))

  (func $webbrowser_query_interface_wa (param $this i32) (param $iid_wa i32)
      (param $out i32) (result i32)
    (local $vtbl i32) (local $wrapper i32)
    (if (i32.eqz (local.get $out)) (then (return (i32.const 0x80004003)))) ;; E_POINTER
    (call $gs32 (local.get $out) (i32.const 0))
    (if (i32.eqz (local.get $iid_wa)) (then (return (i32.const 0x80004003))))
    (call $webbrowser_init_vtables)
    ;; IUnknown / IOleObject {00000112-0000-0000-C000-000000000046}.
    (if (i32.or
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000))
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x00000112) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000)))
      (then (local.set $vtbl (global.get $WEBBROWSER_OLEOBJ_VTBL))))
    ;; IPersistStreamInit {7FD52380-4E07-101B-AE2D-08002B2EC713} /
    ;; IPersist {0000010C-0000-0000-C000-000000000046}.
    (if (i32.or
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x7FD52380) (i32.const 0x101B4E07) (i32.const 0x00082DAE) (i32.const 0x13C72E2B))
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x0000010C) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000)))
      (then (local.set $vtbl (global.get $WEBBROWSER_PSI_VTBL))))
    ;; IOleControl {B196B288-BAB4-101A-B69C-00AA00341D07}.
    (if (call $guid_words_equal (local.get $iid_wa)
          (i32.const 0xB196B288) (i32.const 0x101ABAB4) (i32.const 0xAA009CB6) (i32.const 0x071D3400))
      (then (local.set $vtbl (global.get $WEBBROWSER_OLECTL_VTBL))))
    ;; IWebBrowser2 {D30C1661-CDAF-11D0-8A3E-00C04FC9E26E} derives from
    ;; IWebBrowserApp {0002DF05-0000-0000-C000-000000000046}, IWebBrowser
    ;; {EAB22AC1-30C1-11CF-A7EB-0000C05BAE0B} and IDispatch
    ;; {00020400-0000-0000-C000-000000000046}: one vtable answers all four.
    (if (i32.or
          (i32.or
            (call $guid_words_equal (local.get $iid_wa)
              (i32.const 0xD30C1661) (i32.const 0x11D0CDAF) (i32.const 0xC0003E8A) (i32.const 0x6EE2C94F))
            (call $guid_words_equal (local.get $iid_wa)
              (i32.const 0x0002DF05) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000)))
          (i32.or
            (call $guid_words_equal (local.get $iid_wa)
              (i32.const 0xEAB22AC1) (i32.const 0x11CF30C1) (i32.const 0x0000EBA7) (i32.const 0x0BAE5BC0))
            (call $guid_words_equal (local.get $iid_wa)
              (i32.const 0x00020400) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000))))
      (then (local.set $vtbl (global.get $WEBBROWSER_WB2_VTBL))))
    ;; IOleInPlaceObject {00000113-0000-0000-C000-000000000046} derives from
    ;; IOleWindow {00000114-0000-0000-C000-000000000046}.
    (if (i32.or
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x00000113) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000))
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x00000114) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000)))
      (then (local.set $vtbl (global.get $WEBBROWSER_IPO_VTBL))))
    ;; IViewObject2 {00000127-0000-0000-C000-000000000046} derives from
    ;; IViewObject {0000010D-0000-0000-C000-000000000046}. IViewObjectEx is
    ;; not answered: a container falls back to IViewObject2 (an IE4-era
    ;; control has no Ex).
    (if (i32.or
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x00000127) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000))
          (call $guid_words_equal (local.get $iid_wa)
            (i32.const 0x0000010D) (i32.const 0) (i32.const 0x000000C0) (i32.const 0x46000000)))
      (then (local.set $vtbl (global.get $WEBBROWSER_VO_VTBL))))
    (if (i32.eqz (local.get $vtbl)) (then (return (i32.const 0x80004002)))) ;; E_NOINTERFACE
    (local.set $wrapper (call $dx_get_wrapper_for_vtbl
      (call $dx_slot_of (call $dx_from_this (local.get $this))) (local.get $vtbl)))
    (if (i32.eqz (local.get $wrapper)) (then (return (i32.const 0x8007000E)))) ;; E_OUTOFMEMORY
    (drop (call $dx_com_addref (local.get $this)))
    (call $gs32 (local.get $out) (local.get $wrapper))
    (i32.const 0))

  (func $webbrowser_query_interface (param $this i32) (param $iid i32) (param $out i32) (result i32)
    (call $webbrowser_query_interface_wa (local.get $this)
      (if (result i32) (local.get $iid)
        (then (call $g2w (local.get $iid)))
        (else (i32.const 0)))
      (local.get $out)))

  ;; Write CLSID_WebBrowser to a guest CLSID*.
  (func $webbrowser_write_clsid (param $out i32) (result i32)
    (if (i32.eqz (local.get $out)) (then (return (i32.const 0x80004003))))
    (call $gs32 (local.get $out) (i32.const 0x8856F961))
    (call $gs32 (i32.add (local.get $out) (i32.const 4)) (i32.const 0x11D0340A))
    (call $gs32 (i32.add (local.get $out) (i32.const 8)) (i32.const 0xC0006BA9))
    (call $gs32 (i32.add (local.get $out) (i32.const 12)) (i32.const 0xA205D74F))
    (i32.const 0))

  ;; ---- the in-place window ----
  ;; A native child of the container's window (ctrl_class 36, registered with
  ;; the renderer as "Shell Embedding", the class name the real control's
  ;; window has). It paints its client COLOR_WINDOW and nothing else.
  (func $webbrowser_view_live (param $state i32) (result i32)
    (local $hwnd i32)
    (local.set $hwnd (call $gl32 (local.get $state)))
    (if (i32.eqz (local.get $hwnd)) (then (return (i32.const 0))))
    (if (i32.lt_s (call $wnd_table_find (local.get $hwnd)) (i32.const 0))
      (then (call $gs32 (local.get $state) (i32.const 0)) (return (i32.const 0))))
    (local.get $hwnd))

  (func $webbrowser_view_create (param $state i32)
    (local $parent i32) (local $hwnd i32)
    (local $l i32) (local $t i32) (local $w i32) (local $h i32)
    (if (call $webbrowser_view_live (local.get $state)) (then (return)))
    (local.set $parent (call $gl32 (i32.add (local.get $state) (i32.const 28))))
    ;; No container window, or USER out of handles: no view, as a real
    ;; CreateWindowEx under a dead parent or a full table would give none.
    (if (i32.or (i32.eqz (local.get $parent))
          (i32.lt_s (call $wnd_table_find (local.get $parent)) (i32.const 0)))
      (then (return)))
    (if (i32.lt_s (call $wnd_table_find (i32.const 0)) (i32.const 0)) (then (return)))
    (local.set $l (call $gl32 (i32.add (local.get $state) (i32.const 32))))
    (local.set $t (call $gl32 (i32.add (local.get $state) (i32.const 36))))
    (local.set $w (i32.sub (call $gl32 (i32.add (local.get $state) (i32.const 40))) (local.get $l)))
    (local.set $h (i32.sub (call $gl32 (i32.add (local.get $state) (i32.const 44))) (local.get $t)))
    (if (i32.lt_s (local.get $w) (i32.const 0)) (then (local.set $w (i32.const 0))))
    (if (i32.lt_s (local.get $h) (i32.const 0)) (then (local.set $h (i32.const 0))))
    ;; WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN
    (local.set $hwnd (call $ctrl_create_child
      (local.get $parent) (global.get $WEBBROWSER_VIEW_CLASS) (i32.const 0)
      (local.get $l) (local.get $t) (local.get $w) (local.get $h)
      (i32.const 0x56000000) (i32.const 0)))
    (drop (call $host_create_window
      (local.get $hwnd) (i32.const 0x56000000)
      (local.get $l) (local.get $t) (local.get $w) (local.get $h)
      (i32.const 0) (i32.const 0)))
    (call $host_set_parent (local.get $hwnd) (local.get $parent))
    (call $host_set_window_class (local.get $hwnd) "Shell Embedding")
    (call $gs32 (local.get $state) (local.get $hwnd)))

  ;; The parent's pixels under the view are stale once it leaves: the
  ;; children share the top-level's canvas, so the parent must repaint them.
  (func $webbrowser_view_expose (param $hwnd i32)
    (local $xy i32) (local $wh i32) (local $x i32) (local $y i32)
    (local.set $xy (call $ctrl_get_xy_packed (local.get $hwnd)))
    (local.set $wh (call $ctrl_get_wh_packed (local.get $hwnd)))
    (local.set $x (i32.extend16_s (local.get $xy)))
    (local.set $y (i32.shr_s (local.get $xy) (i32.const 16)))
    (if (call $wnd_get_parent (local.get $hwnd))
      (then (call $invalidate_rect_core (call $wnd_get_parent (local.get $hwnd))
        (local.get $x) (local.get $y)
        (i32.add (local.get $x) (i32.and (local.get $wh) (i32.const 0xFFFF)))
        (i32.add (local.get $y) (i32.shr_u (local.get $wh) (i32.const 16)))
        (i32.const 1)))))

  (func $webbrowser_view_destroy (param $state i32)
    (local $hwnd i32)
    (local.set $hwnd (call $webbrowser_view_live (local.get $state)))
    (call $gs32 (local.get $state) (i32.const 0))
    (if (i32.eqz (local.get $hwnd)) (then (return)))
    (call $webbrowser_view_expose (local.get $hwnd))
    (call $wnd_destroy_recursive (local.get $hwnd)))

  (func $webbrowser_view_show (param $state i32) (param $show i32)
    (local $hwnd i32) (local $style i32)
    (local.set $hwnd (call $webbrowser_view_live (local.get $state)))
    (if (i32.eqz (local.get $hwnd)) (then (return)))
    (local.set $style (call $wnd_get_style (local.get $hwnd)))
    (if (i32.eq (i32.ne (i32.and (local.get $style) (i32.const 0x10000000)) (i32.const 0))
          (i32.ne (local.get $show) (i32.const 0)))
      (then (return)))
    (if (local.get $show)
      (then
        (drop (call $wnd_set_style (local.get $hwnd) (i32.or (local.get $style) (i32.const 0x10000000))))
        (drop (call $host_show_window (local.get $hwnd) (i32.const 5)))
        (call $invalidate_hwnd (local.get $hwnd)))
      (else
        (drop (call $wnd_set_style (local.get $hwnd) (i32.and (local.get $style) (i32.const 0xEFFFFFFF))))
        (drop (call $host_show_window (local.get $hwnd) (i32.const 0)))
        (call $webbrowser_view_expose (local.get $hwnd)))))

  ;; ctrl_class 36: an empty document is a COLOR_WINDOW page.
  (func $webbrowser_view_wndproc
    (param $hwnd i32) (param $msg i32) (param $wParam i32) (param $lParam i32) (result i32)
    (local $wh i32) (local $hdc i32)
    (if (i32.eq (local.get $msg) (i32.const 0x0014)) ;; WM_ERASEBKGND: the paint fills
      (then (return (i32.const 1))))
    (if (i32.eq (local.get $msg) (i32.const 0x000F))
      (then
        (local.set $wh (call $ctrl_get_wh_packed (local.get $hwnd)))
        (local.set $hdc (select (local.get $wParam)
          (i32.add (local.get $hwnd) (i32.const 0x40000))
          (i32.ne (local.get $wParam) (i32.const 0))))
        (drop (call $gdi_native_fill_rect (local.get $hdc)
          (i32.const 0) (i32.const 0)
          (i32.and (local.get $wh) (i32.const 0xFFFF))
          (i32.shr_u (local.get $wh) (i32.const 16))
          (call $gdi_system_brush (i32.const 5)))))) ;; COLOR_WINDOW
    (i32.const 0))

  ;; Handlers below return through $amstream_finish (09a7-handlers-dispatch):
  ;; EAX = hr, then pop the stdcall arguments.

  ;; ---- shared IUnknown, every interface (one identity, one count) ----
  (func $handle_WebBrowser_QueryInterface (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish
      (call $webbrowser_query_interface (local.get $arg0) (local.get $arg1) (local.get $arg2))
      (i32.const 16)))
  ;; AddRef aliases $handle_dx_com_addref (api_table.json). The final Release
  ;; destroys the view and gives back, through guest calls, the in-place site
  ;; (without OnInPlaceDeactivate: a container that releases an active
  ;; control has already let go of it), every advise sink and the client site.
  (func $handle_WebBrowser_Release (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $entry i32) (local $site i32) (local $state i32) (local $inplace i32) (local $ctx i32)
    (local.set $entry (call $dx_from_this (local.get $arg0)))
    (if (i32.ne (load.field DxObject refcount (local.get $entry)) (i32.const 1))
      (then (call $amstream_finish (call $dx_com_release_basic (local.get $arg0)) (i32.const 8))
            (return)))
    (local.set $site (load.field DxObject misc0 (local.get $entry)))
    (local.set $state (load.field DxObject misc1 (local.get $entry)))
    (store.field DxObject misc0 (local.get $entry) (i32.const 0))
    (store.field DxObject misc1 (local.get $entry) (i32.const 0))
    (drop (call $dx_com_release_basic (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0) (i32.const 8)) (return)))
    (call $webbrowser_view_destroy (local.get $state))
    (local.set $inplace (call $gl32 (i32.add (local.get $state) (i32.const 4))))
    (call $gs32 (i32.add (local.get $state) (i32.const 4)) (i32.const 0))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 40) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 8))
      (local.get $state) (local.get $site) (i32.const 0) (local.get $inplace)
      (call $gl32 (i32.add (local.get $state) (i32.const 120)))))
    (call $gs32 (i32.add (local.get $state) (i32.const 120)) (i32.const 0))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (i32.const 1))
    (call $webbrowser_teardown_next (local.get $ctx)))

  ;; Operation 40 kind 1. ctx: root = state, p1 = client site, p2 = last
  ;; advise connection released, p3 = in-place site, p4 = view advise sink.
  (func $webbrowser_teardown_next (param $ctx i32)
    (local $iface i32)
    (local.set $iface (call $gl32 (i32.add (local.get $ctx) (i32.const 32))))
    (if (local.get $iface)
      (then
        (call $gs32 (i32.add (local.get $ctx) (i32.const 32)) (i32.const 0))
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $iface) (i32.const 2))
          (then (return)))))
    (if (call $ole_static_final_guest_advise_next (local.get $ctx)) (then (return)))
    (local.set $iface (call $gl32 (i32.add (local.get $ctx) (i32.const 36))))
    (if (local.get $iface)
      (then
        (call $gs32 (i32.add (local.get $ctx) (i32.const 36)) (i32.const 0))
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $iface) (i32.const 2))
          (then (return)))))
    (local.set $iface (call $gl32 (i32.add (local.get $ctx) (i32.const 24))))
    (if (local.get $iface)
      (then
        (call $gs32 (i32.add (local.get $ctx) (i32.const 24)) (i32.const 0))
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $iface) (i32.const 2))
          (then (return)))))
    (call $webbrowser_state_free (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (call $ole_guest_callback_finish (local.get $ctx) (i32.const 0)))

  ;; CACA0011 resumes operation 39 ($ole_guest_callback_continue) after a
  ;; guest site AddRef (stage 0) or Release (stage 1). Context: root = this,
  ;; p1 = new site, p3 = former site. Stage 0 publishes the new site before
  ;; releasing the former one, the COM replacement order.
  (func $webbrowser_site_continue (param $ctx i32)
    (local $entry i32) (local $old i32)
    (if (i32.eqz (call $gl32 (i32.add (local.get $ctx) (i32.const 8))))
      (then
        (local.set $entry (call $dx_from_this (call $gl32 (i32.add (local.get $ctx) (i32.const 20)))))
        (if (local.get $entry)
          (then (store.field DxObject misc0 (local.get $entry)
            (call $gl32 (i32.add (local.get $ctx) (i32.const 24))))))
        (local.set $old (call $gl32 (i32.add (local.get $ctx) (i32.const 32))))
        (if (local.get $old)
          (then
            (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 1))
            (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $old) (i32.const 2))
              (then (return)))))))
    (call $ole_guest_callback_finish (local.get $ctx) (i32.const 0)))

  ;; ---- operation 40: the object's multi-call transactions ----
  ;; ctx+44 is the kind: 1 final Release, 2 DoVerb activation, 3
  ;; InPlaceDeactivate, 4 Close, 5 UIDeactivate, 6 IViewObject::SetAdvise. ctx+8 is the stage within
  ;; it and ctx+40 the in-place deactivation phase. root is always the state
  ;; block; EAX is the HRESULT of the guest method that just returned.
  (func $webbrowser_txn_continue (param $ctx i32)
    (local $kind i32) (local $state i32)
    (local.set $kind (call $gl32 (i32.add (local.get $ctx) (i32.const 44))))
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (if (i32.eq (local.get $kind) (i32.const 1))
      (then (call $webbrowser_teardown_next (local.get $ctx)) (return)))
    (if (i32.eq (local.get $kind) (i32.const 2))
      (then
        (call $webbrowser_activate_next (local.get $ctx)
          (i32.load offset=0 (global.get $reg_base)))
        (return)))
    (if (i32.eq (local.get $kind) (i32.const 4))
      (then (call $webbrowser_close_next (local.get $ctx)) (return)))
    (if (i32.eq (local.get $kind) (i32.const 6))
      (then (call $webbrowser_view_advise_next (local.get $ctx)) (return)))
    ;; 3 and 5 end when their deactivation steps do.
    (if (call $webbrowser_deactivate_next (local.get $ctx)) (then (return)))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
    (call $ole_guest_callback_finish (local.get $ctx) (i32.const 0)))

  ;; In-place deactivation, the order a real control uses: the window goes,
  ;; then OnUIDeactivate(FALSE) if UI active, OnInPlaceDeactivate, and the
  ;; held IOleInPlaceSite is released. ctx+40 is the phase, ctx+36 keeps the
  ;; site until its Release. Kind 5 (UIDeactivate) stops after phase 1.
  ;; Returns 1 when a guest call was started.
  (func $webbrowser_deactivate_next (param $ctx i32) (result i32)
    (local $state i32) (local $phase i32) (local $site i32)
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (local.set $phase (call $gl32 (i32.add (local.get $ctx) (i32.const 40))))
    (if (i32.eqz (local.get $phase))
      (then
        (local.set $site (call $gl32 (i32.add (local.get $state) (i32.const 4))))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 36)) (local.get $site))
        (if (i32.eqz (local.get $site)) (then (return (i32.const 0))))
        (if (i32.ne (call $gl32 (i32.add (local.get $ctx) (i32.const 44))) (i32.const 5))
          (then (call $webbrowser_view_destroy (local.get $state))))
        (local.set $phase (i32.const 1))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 40)) (i32.const 1))
        (if (call $webbrowser_flag (local.get $state) (i32.const 4))
          (then
            (call $webbrowser_set_flag (local.get $state) (i32.const 4) (i32.const 0))
            (if (call $ole_guest_callback_invoke2
                  (local.get $ctx) (local.get $site) (i32.const 10) (i32.const 0))
              (then (return (i32.const 1))))))))
    (if (i32.eq (call $gl32 (i32.add (local.get $ctx) (i32.const 44))) (i32.const 5))
      (then (return (i32.const 0))))
    (local.set $site (call $gl32 (i32.add (local.get $ctx) (i32.const 36))))
    (if (i32.eq (local.get $phase) (i32.const 1))
      (then
        (local.set $phase (i32.const 2))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 40)) (i32.const 2))
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 11))
          (then (return (i32.const 1))))))
    (if (i32.eq (local.get $phase) (i32.const 2))
      (then
        (call $gs32 (i32.add (local.get $state) (i32.const 4)) (i32.const 0))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 40)) (i32.const 3))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 36)) (i32.const 0))
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 2))
          (then (return (i32.const 1))))))
    (i32.const 0))

  ;; Close (kind 4): stage 0 deactivates, stage 1 sends IAdviseSink::OnClose
  ;; (slot 7) to each sink through the static handler's notification walk
  ;; (p1 = method, p2 = last connection, p4 = highest connection at start).
  (func $webbrowser_close_next (param $ctx i32)
    (local $state i32)
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (if (i32.eqz (call $gl32 (i32.add (local.get $ctx) (i32.const 8))))
      (then
        (if (call $webbrowser_deactivate_next (local.get $ctx)) (then (return)))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 1))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 24)) (i32.const 7))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 28)) (i32.const 0))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 36))
          (i32.sub (call $gl32 (i32.add (local.get $state) (i32.const 160))) (i32.const 1)))))
    (if (call $ole_static_guest_notify_next (local.get $ctx)) (then (return)))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
    (call $ole_guest_callback_finish (local.get $ctx) (i32.const 0)))

  ;; The IOleInPlaceSite methods activation calls: Release 2, GetWindow 3,
  ;; CanInPlaceActivate 5, OnInPlaceActivate 6, GetWindowContext 8,
  ;; OnUIDeactivate 10, OnInPlaceDeactivate 11 (and OnUIActivate 7 for a UI
  ;; verb). Checked before the first call so activation never stops halfway.
  (func $webbrowser_inplace_site_valid (param $site i32) (param $ui i32) (result i32)
    (i32.and
      (i32.and
        (i32.and (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 2)) (i32.const 0))
                 (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 3)) (i32.const 0)))
        (i32.and (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 5)) (i32.const 0))
                 (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 6)) (i32.const 0))))
      (i32.and
        (i32.and (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 8)) (i32.const 0))
                 (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 10)) (i32.const 0)))
        (i32.and (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 11)) (i32.const 0))
                 (i32.or (i32.eqz (local.get $ui))
                   (i32.ne (call $ole_guest_method_addr (local.get $site) (i32.const 7)) (i32.const 0)))))))

  ;; A verb that UI-activates: OLEIVERB_UIACTIVATE, SHOW, PRIMARY, and an
  ;; unrecognised positive verb, which OLE treats as PRIMARY.
  (func $webbrowser_verb_is_ui (param $verb i32) (result i32)
    (i32.or (i32.ge_s (local.get $verb) (i32.const 0))
      (i32.or (i32.eq (local.get $verb) (i32.const -4)) (i32.eq (local.get $verb) (i32.const -1)))))

  ;; Fail an activation that holds an unpublished in-place site: release it
  ;; (stage 20), then finish with the failure kept in p4.
  (func $webbrowser_activate_fail (param $ctx i32) (param $hr i32)
    (local $state i32) (local $pending i32)
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (local.set $pending (call $gl32 (i32.add (local.get $state) (i32.const 112))))
    (call $gs32 (i32.add (local.get $state) (i32.const 112)) (i32.const 0))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 36)) (local.get $hr))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 20))
    (if (local.get $pending)
      (then
        (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $pending) (i32.const 2))
          (then (return)))))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
    (call $ole_guest_callback_finish (local.get $ctx) (local.get $hr)))

  ;; DoVerb activation (kind 2). ctx: p1 = verb, p2 = the site QueryInterface
  ;; went to, p3 = DoVerb's result on success. Stage N means the call
  ;; started at stage N has returned with HRESULT $hr:
  ;;   1 QueryInterface(IID_IOleInPlaceSite)   2 CanInPlaceActivate (S_OK only)
  ;;   3 GetWindow                             4 OnInPlaceActivate
  ;;   5 GetWindowContext (then the view)      6 frame Release
  ;;   7 UI window Release                     8 OnUIActivate
  ;;   20 Release of a refused site
  (func $webbrowser_activate_next (param $ctx i32) (param $hr i32)
    (local $state i32) (local $stage i32) (local $site i32) (local $p i32)
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (local.set $stage (call $gl32 (i32.add (local.get $ctx) (i32.const 8))))
    (if (i32.eq (local.get $stage) (i32.const 20))
      (then
        (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
        (call $ole_guest_callback_finish (local.get $ctx)
          (call $gl32 (i32.add (local.get $ctx) (i32.const 36))))
        (return)))
    (if (i32.eq (local.get $stage) (i32.const 1))
      (then
        (local.set $site (call $gl32 (i32.add (local.get $state) (i32.const 100))))
        (call $gs32 (i32.add (local.get $state) (i32.const 100)) (i32.const 0))
        (if (i32.or (i32.lt_s (local.get $hr) (i32.const 0)) (i32.eqz (local.get $site)))
          (then
            (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
            (call $ole_guest_callback_finish (local.get $ctx)
              (select (local.get $hr) (i32.const 0x80004002) (i32.lt_s (local.get $hr) (i32.const 0))))
            (return)))
        (call $gs32 (i32.add (local.get $state) (i32.const 112)) (local.get $site))
        (if (i32.eqz (call $webbrowser_inplace_site_valid (local.get $site)
              (call $webbrowser_verb_is_ui (call $gl32 (i32.add (local.get $ctx) (i32.const 24))))))
          (then
            (if (i32.eqz (call $ole_guest_method_addr (local.get $site) (i32.const 2)))
              (then (call $gs32 (i32.add (local.get $state) (i32.const 112)) (i32.const 0))))
            (call $webbrowser_activate_fail (local.get $ctx) (i32.const 0x80004002))
            (return)))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 2))
        (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 5)))
        (return)))
    (if (i32.eq (local.get $stage) (i32.const 2))
      (then
        ;; Only S_OK permits activation (S_FALSE refuses it).
        (if (local.get $hr)
          (then (call $webbrowser_activate_fail (local.get $ctx) (i32.const 0x80004005)) (return)))
        (call $gs32 (i32.add (local.get $state) (i32.const 28)) (i32.const 0))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 3))
        (drop (call $ole_guest_callback_invoke2 (local.get $ctx)
          (call $gl32 (i32.add (local.get $state) (i32.const 112))) (i32.const 3)
          (i32.add (local.get $state) (i32.const 28))))
        (return)))
    (if (i32.eq (local.get $stage) (i32.const 3))
      (then
        ;; No window from the site: the hwndParent DoVerb was given.
        (if (i32.or (i32.lt_s (local.get $hr) (i32.const 0))
              (i32.eqz (call $gl32 (i32.add (local.get $state) (i32.const 28)))))
          (then (call $gs32 (i32.add (local.get $state) (i32.const 28))
            (call $gl32 (i32.add (local.get $state) (i32.const 116))))))
        ;; In-place active from here: publish the site.
        (local.set $site (call $gl32 (i32.add (local.get $state) (i32.const 112))))
        (call $gs32 (i32.add (local.get $state) (i32.const 4)) (local.get $site))
        (call $gs32 (i32.add (local.get $state) (i32.const 112)) (i32.const 0))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 4))
        (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 6)))
        (return)))
    (local.set $site (call $gl32 (i32.add (local.get $state) (i32.const 4))))
    (if (i32.eq (local.get $stage) (i32.const 4))
      (then
        ;; GetWindowContext(&frame, &uiwindow, &pos, &clip, &frameinfo). The
        ;; position already holds DoVerb's lprcPosRect, kept if this fails.
        (call $gs32 (i32.add (local.get $state) (i32.const 104)) (i32.const 0))
        (call $gs32 (i32.add (local.get $state) (i32.const 108)) (i32.const 0))
        (call $zero_memory (call $g2w (i32.add (local.get $state) (i32.const 64))) (i32.const 20))
        (call $gs32 (i32.add (local.get $state) (i32.const 64)) (i32.const 20))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 5))
        (drop (call $ole_guest_callback_invoke6 (local.get $ctx) (local.get $site) (i32.const 8)
          (i32.add (local.get $state) (i32.const 104)) (i32.add (local.get $state) (i32.const 108))
          (i32.add (local.get $state) (i32.const 32)) (i32.add (local.get $state) (i32.const 48))
          (i32.add (local.get $state) (i32.const 64))))
        (return)))
    (if (i32.eq (local.get $stage) (i32.const 5))
      (then
        (call $webbrowser_view_create (local.get $state))
        (local.set $stage (i32.const 6))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 6))
        (local.set $p (call $gl32 (i32.add (local.get $state) (i32.const 104))))
        (call $gs32 (i32.add (local.get $state) (i32.const 104)) (i32.const 0))
        (if (local.get $p)
          (then (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $p) (i32.const 2))
            (then (return)))))))
    (if (i32.eq (local.get $stage) (i32.const 6))
      (then
        (local.set $stage (i32.const 7))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 7))
        (local.set $p (call $gl32 (i32.add (local.get $state) (i32.const 108))))
        (call $gs32 (i32.add (local.get $state) (i32.const 108)) (i32.const 0))
        (if (local.get $p)
          (then (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $p) (i32.const 2))
            (then (return)))))))
    (if (i32.eq (local.get $stage) (i32.const 7))
      (then
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 8))
        (if (i32.and
              (call $webbrowser_verb_is_ui (call $gl32 (i32.add (local.get $ctx) (i32.const 24))))
              (i32.eqz (call $webbrowser_flag (local.get $state) (i32.const 4))))
          (then
            (call $webbrowser_set_flag (local.get $state) (i32.const 4) (i32.const 1))
            (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 7))
              (then (return)))))))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 0))
    (call $ole_guest_callback_finish (local.get $ctx) (call $gl32 (i32.add (local.get $ctx) (i32.const 32)))))

  ;; ---- IOleObject ----
  ;; The object owns one reference on its client site (misc0). A guest site
  ;; is AddRef'd before it is published and the former one Released after.
  (func $handle_WebBrowserOleObject_SetClientSite (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $entry i32) (local $old i32) (local $ctx i32)
    (local.set $entry (call $dx_from_this (local.get $arg0)))
    (if (i32.eqz (local.get $entry))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    (local.set $old (load.field DxObject misc0 (local.get $entry)))
    (if (i32.eq (local.get $old) (local.get $arg1))
      (then (call $amstream_finish (i32.const 0) (i32.const 12)) (return)))
    (if (i32.or
          (i32.and (i32.ne (local.get $arg1) (i32.const 0))
            (i32.eqz (call $ole_guest_method_addr (local.get $arg1) (i32.const 1))))
          (i32.and (i32.ne (local.get $old) (i32.const 0))
            (i32.eqz (call $ole_guest_method_addr (local.get $old) (i32.const 2)))))
      (then (call $amstream_finish (i32.const 0x80004002) (i32.const 12)) (return)))
    (if (i32.eqz (local.get $arg1))
      (then (store.field DxObject misc0 (local.get $entry) (i32.const 0))))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 39) (i32.eqz (local.get $arg1))
      (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 12))
      (local.get $arg0) (local.get $arg1) (i32.const 0) (local.get $old) (i32.const 0)))
    (if (local.get $arg1)
      (then (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $arg1) (i32.const 1))))
      (else (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $old) (i32.const 2))))))
  ;; Hands out an AddRef'd site through the shared GetClientSite completion
  ;; (operation 2 writes *ppSite and returns S_OK). No site: S_OK with NULL.
  (func $handle_WebBrowserOleObject_GetClientSite (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $entry i32) (local $site i32) (local $ctx i32)
    (if (i32.eqz (local.get $arg1))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 12)) (return)))
    (call $gs32 (local.get $arg1) (i32.const 0))
    (local.set $entry (call $dx_from_this (local.get $arg0)))
    (if (local.get $entry)
      (then (local.set $site (load.field DxObject misc0 (local.get $entry)))))
    (if (i32.eqz (local.get $site))
      (then (call $amstream_finish (i32.const 0) (i32.const 12)) (return)))
    (if (i32.eqz (call $ole_guest_method_addr (local.get $site) (i32.const 1)))
      (then (call $amstream_finish (i32.const 0x80004002) (i32.const 12)) (return)))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 2) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 12))
      (local.get $arg0) (local.get $site) (local.get $arg1) (i32.const 0) (i32.const 0)))
    (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $site) (i32.const 1))))
  ;; Container/document names are only window-title material for a server.
  (func $handle_WebBrowserOleObject_SetHostNames (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish (i32.const 0) (i32.const 16)))
  ;; A blank document has nothing to save under any OLECLOSE option. Close
  ;; deactivates an in-place active control (window, OnUIDeactivate,
  ;; OnInPlaceDeactivate, site Release) and then sends OnClose to every advise
  ;; sink, the order an ATL control's Close uses. The client site stays: the
  ;; container clears it with SetClientSite(NULL).
  (func $handle_WebBrowserOleObject_Close (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $entry i32) (local $state i32) (local $ctx i32)
    (if (i32.gt_u (local.get $arg1) (i32.const 2))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 12)) (return)))
    (local.set $entry (call $dx_from_this (local.get $arg0)))
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    (if (call $webbrowser_flag (local.get $state) (i32.const 8))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    ;; Validate every sink's OnClose before changing anything, so a malformed
    ;; sink cannot cause half a Close.
    (if (i32.and (call $ole_static_has_guest_advise (local.get $state))
          (i32.eqz (call $ole_static_guest_notify_valid (local.get $state) (i32.const 7))))
      (then (call $amstream_finish (i32.const 0x80004002) (i32.const 12)) (return)))
    (store.field DxObject flags (local.get $entry)
      (i32.or (load.field DxObject flags (local.get $entry)) (i32.const 2)))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 1))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 40) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 12))
      (local.get $state) (i32.const 0) (i32.const 0) (i32.const 0) (i32.const 0)))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (i32.const 4))
    (call $webbrowser_close_next (local.get $ctx)))

  ;; DoVerb(this, iVerb, lpmsg, pActiveSite, lindex, hwndParent, lprcPosRect).
  ;; OLEIVERB_INPLACEACTIVATE (-5) runs the in-place activation sequence
  ;; through the active site (the client site when pActiveSite is NULL):
  ;; QueryInterface(IOleInPlaceSite), CanInPlaceActivate, GetWindow,
  ;; OnInPlaceActivate, GetWindowContext (the frame and UI window it returns
  ;; are released), then the view window is made in the site's window at the
  ;; position rectangle. UIACTIVATE (-4), SHOW (-1) and PRIMARY (0) also call
  ;; OnUIActivate; a positive verb nobody defined does PRIMARY and answers
  ;; OLEOBJ_S_INVALIDVERB. HIDE (-3) hides the view. OPEN (-2) and every other
  ;; negative verb are E_NOTIMPL: the control has no window of its own to open.
  (func $handle_WebBrowserOleObject_DoVerb (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $esp i32) (local $site i32) (local $rect i32)
    (local $ui i32) (local $hr i32) (local $ctx i32)
    (local.set $esp (i32.load offset=16 (global.get $reg_base)))
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 32)) (return)))
    (if (i32.eq (local.get $arg1) (i32.const -3))
      (then
        (call $webbrowser_view_show (local.get $state) (i32.const 0))
        (call $amstream_finish (i32.const 0) (i32.const 32)) (return)))
    (if (i32.and (i32.lt_s (local.get $arg1) (i32.const 0))
          (i32.and (i32.ne (local.get $arg1) (i32.const -5))
            (i32.and (i32.ne (local.get $arg1) (i32.const -4)) (i32.ne (local.get $arg1) (i32.const -1)))))
      (then (call $amstream_finish (i32.const 0x80004001) (i32.const 32)) (return)))
    (if (call $webbrowser_flag (local.get $state) (i32.const 8))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 32)) (return)))
    (local.set $ui (call $webbrowser_verb_is_ui (local.get $arg1)))
    (local.set $hr (select (i32.const 0x00040180) (i32.const 0) ;; OLEOBJ_S_INVALIDVERB
      (i32.gt_s (local.get $arg1) (i32.const 0))))
    ;; Already in-place active: show the view, and UI-activate if asked.
    (local.set $site (call $gl32 (i32.add (local.get $state) (i32.const 4))))
    (if (local.get $site)
      (then
        (call $webbrowser_view_show (local.get $state) (i32.const 1))
        (if (i32.or (i32.eqz (local.get $ui)) (call $webbrowser_flag (local.get $state) (i32.const 4)))
          (then (call $amstream_finish (local.get $hr) (i32.const 32)) (return)))
        (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 1))
        (local.set $ctx (call $ole_guest_callback_context
          (i32.const 40) (i32.const 7) (call $gl32 (local.get $esp))
          (i32.add (local.get $esp) (i32.const 32))
          (local.get $state) (local.get $arg1) (i32.const 0) (local.get $hr) (i32.const 0)))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (i32.const 2))
        (call $webbrowser_activate_next (local.get $ctx) (i32.const 0))
        (return)))
    (local.set $site (local.get $arg3))
    (if (i32.eqz (local.get $site))
      (then (local.set $site (load.field DxObject misc0 (call $dx_from_this (local.get $arg0))))))
    (if (i32.eqz (local.get $site))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 32)) (return)))
    (if (i32.eqz (call $ole_guest_method_addr (local.get $site) (i32.const 0)))
      (then (call $amstream_finish (i32.const 0x80004002) (i32.const 32)) (return)))
    ;; DoVerb's own parent and rectangle stand until the site answers.
    (call $gs32 (i32.add (local.get $state) (i32.const 116))
      (call $gl32 (i32.add (local.get $esp) (i32.const 24))))
    (local.set $rect (call $gl32 (i32.add (local.get $esp) (i32.const 28))))
    (if (local.get $rect)
      (then (memory.copy (call $g2w (i32.add (local.get $state) (i32.const 32)))
        (call $g2w (local.get $rect)) (i32.const 16))))
    ;; IID_IOleInPlaceSite {00000119-0000-0000-C000-000000000046}.
    (call $gs32 (i32.add (local.get $state) (i32.const 84)) (i32.const 0x00000119))
    (call $gs32 (i32.add (local.get $state) (i32.const 88)) (i32.const 0))
    (call $gs32 (i32.add (local.get $state) (i32.const 92)) (i32.const 0x000000C0))
    (call $gs32 (i32.add (local.get $state) (i32.const 96)) (i32.const 0x46000000))
    (call $gs32 (i32.add (local.get $state) (i32.const 100)) (i32.const 0))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 1))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 40) (i32.const 1) (call $gl32 (local.get $esp))
      (i32.add (local.get $esp) (i32.const 32))
      (local.get $state) (local.get $arg1) (local.get $site) (local.get $hr) (i32.const 0)))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (i32.const 2))
    (drop (call $ole_guest_callback_invoke3 (local.get $ctx) (local.get $site) (i32.const 0)
      (i32.add (local.get $state) (i32.const 84)) (i32.add (local.get $state) (i32.const 100)))))
  ;; Also IPersist::GetClassID (same arguments, same answer).
  (func $handle_WebBrowserOleObject_GetUserClassID (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish (call $webbrowser_write_clsid (local.get $arg1)) (i32.const 12)))
  ;; (this, dwDrawAspect, SIZEL*) -- HIMETRIC extent kept in state +20/+24.
  (func $handle_WebBrowserOleObject_SetExtent (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $arg2)) (i32.eqz (local.get $state)))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 16)) (return)))
    (call $gs32 (i32.add (local.get $state) (i32.const 20)) (call $gl32 (local.get $arg2)))
    (call $gs32 (i32.add (local.get $state) (i32.const 24)) (call $gl32 (i32.add (local.get $arg2) (i32.const 4))))
    (call $amstream_finish (i32.const 0) (i32.const 16)))
  (func $handle_WebBrowserOleObject_GetExtent (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $arg2)) (i32.eqz (local.get $state)))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 16)) (return)))
    (call $gs32 (local.get $arg2) (call $gl32 (i32.add (local.get $state) (i32.const 20))))
    (call $gs32 (i32.add (local.get $arg2) (i32.const 4)) (call $gl32 (i32.add (local.get $state) (i32.const 24))))
    (call $amstream_finish (i32.const 0) (i32.const 16)))
  ;; Advise / Unadvise / EnumAdvise are the static handler's advise holder
  ;; over the state block (see the layout above): Advise AddRefs the guest
  ;; sink and publishes a non-zero connection (operation 5), Unadvise releases
  ;; it or answers OLE_E_NOCONNECTION (operation 6), EnumAdvise snapshots the
  ;; sinks into an IEnumSTATDATA (operations 8/9/10). The final Release gives
  ;; back every sink still held. A sink must also have Release, which is
  ;; checked here so that teardown can never stop on one.
  (func $handle_WebBrowserOleObject_Advise (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 16)) (return)))
    (if (i32.and (i32.and (i32.ne (local.get $arg1) (i32.const 0)) (i32.ne (local.get $arg2) (i32.const 0)))
          (i32.eqz (call $ole_guest_method_addr (local.get $arg1) (i32.const 2))))
      (then
        (call $gs32 (local.get $arg2) (i32.const 0))
        (call $amstream_finish (i32.const 0x80004002) (i32.const 16)) (return)))
    (call $handle_IOleObject_Advise (local.get $state) (local.get $arg1) (local.get $arg2)
      (local.get $arg3) (local.get $arg4) (local.get $name_ptr)))
  (func $handle_WebBrowserOleObject_Unadvise (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    (call $handle_IOleObject_Unadvise (local.get $state) (local.get $arg1) (local.get $arg2)
      (local.get $arg3) (local.get $arg4) (local.get $name_ptr)))
  (func $handle_WebBrowserOleObject_EnumAdvise (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    (call $handle_IOleObject_EnumAdvise (local.get $state) (local.get $arg1) (local.get $arg2)
      (local.get $arg3) (local.get $arg4) (local.get $name_ptr)))
  ;; OLEMISC_SETCLIENTSITEFIRST | ACTIVATEWHENVISIBLE | INSIDEOUT |
  ;; CANTLINKINSIDE | RECOMPOSEONRESIZE: the WebBrowser control's status.
  (func $handle_WebBrowserOleObject_GetMiscStatus (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (if (i32.eqz (local.get $arg2))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 16)) (return)))
    (call $gs32 (local.get $arg2) (i32.const 0x00020191))
    (call $amstream_finish (i32.const 0) (i32.const 16)))

  ;; ---- IOleInPlaceObject / IOleWindow ----
  (func $handle_WebBrowserInPlaceObject_GetWindow (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $hwnd i32)
    (if (i32.eqz (local.get $arg1))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 12)) (return)))
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (local.get $state) (then (local.set $hwnd (call $webbrowser_view_live (local.get $state)))))
    (call $gs32 (local.get $arg1) (local.get $hwnd))
    (call $amstream_finish (select (i32.const 0) (i32.const 0x80004005) (local.get $hwnd)) (i32.const 12)))
  (func $handle_WebBrowserInPlaceObject_InPlaceDeactivate (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (if (call $webbrowser_deactivate_start (local.get $arg0) (i32.const 3)) (then (return)))
    (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 8)))
  ;; OnUIDeactivate(FALSE) when UI active; the control stays in-place active.
  (func $handle_WebBrowserInPlaceObject_UIDeactivate (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (if (call $webbrowser_deactivate_start (local.get $arg0) (i32.const 5)) (then (return)))
    (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 8)))
  ;; Starts kind 3 or 5 on a one-argument (this) call; 0 when the object has
  ;; no state or another transaction is running (the caller answers
  ;; E_UNEXPECTED).
  (func $webbrowser_deactivate_start (param $this i32) (param $kind i32) (result i32)
    (local $state i32) (local $ctx i32)
    (local.set $state (call $webbrowser_state (local.get $this)))
    (if (i32.eqz (local.get $state)) (then (return (i32.const 0))))
    (if (call $webbrowser_flag (local.get $state) (i32.const 8)) (then (return (i32.const 0))))
    (call $webbrowser_set_flag (local.get $state) (i32.const 8) (i32.const 1))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 40) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 8))
      (local.get $state) (i32.const 0) (i32.const 0) (i32.const 0) (i32.const 0)))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (local.get $kind))
    (call $webbrowser_txn_continue (local.get $ctx))
    (i32.const 1))
  ;; (this, lprcPosRect, lprcClipRect): the container moved or resized the
  ;; control's place; the view follows the position rectangle.
  (func $handle_WebBrowserInPlaceObject_SetObjectRects (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $hwnd i32) (local $l i32) (local $t i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eqz (local.get $arg1)))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 16)) (return)))
    (memory.copy (call $g2w (i32.add (local.get $state) (i32.const 32)))
      (call $g2w (local.get $arg1)) (i32.const 16))
    (if (local.get $arg2)
      (then (memory.copy (call $g2w (i32.add (local.get $state) (i32.const 48)))
        (call $g2w (local.get $arg2)) (i32.const 16))))
    (local.set $hwnd (call $webbrowser_view_live (local.get $state)))
    (if (local.get $hwnd)
      (then
        (local.set $l (call $gl32 (local.get $arg1)))
        (local.set $t (call $gl32 (i32.add (local.get $arg1) (i32.const 4))))
        (drop (call $move_window_core (local.get $hwnd) (i32.const 0)
          (local.get $l) (local.get $t)
          (i32.sub (call $gl32 (i32.add (local.get $arg1) (i32.const 8))) (local.get $l))
          (i32.sub (call $gl32 (i32.add (local.get $arg1) (i32.const 12))) (local.get $t))
          (i32.const 0x14) (i32.const 0))))) ;; SWP_NOZORDER | SWP_NOACTIVATE
    (call $amstream_finish (i32.const 0) (i32.const 16)))

  ;; ---- IViewObject2 ----
  ;; SetAdvise(this, aspects, advf, pAdvSink): one sink, held like the client
  ;; site -- the new one is AddRef'd and published before the former one is
  ;; Released (operation 40 kind 6; ctx p1 = new sink, p2 = aspects, p3 =
  ;; former sink, p4 = advf). A NULL sink clears it. The control never
  ;; changes its picture, so nothing is ever sent to the sink.
  (func $handle_WebBrowserViewObject_SetAdvise (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $old i32) (local $ctx i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 20)) (return)))
    (local.set $old (call $gl32 (i32.add (local.get $state) (i32.const 120))))
    (if (i32.and (i32.ne (local.get $arg3) (i32.const 0))
          (i32.or (i32.eqz (call $ole_guest_method_addr (local.get $arg3) (i32.const 1)))
                  (i32.eqz (call $ole_guest_method_addr (local.get $arg3) (i32.const 2)))))
      (then (call $amstream_finish (i32.const 0x80004002) (i32.const 20)) (return)))
    (if (i32.eq (local.get $old) (local.get $arg3))
      (then
        (call $gs32 (i32.add (local.get $state) (i32.const 124)) (local.get $arg1))
        (call $gs32 (i32.add (local.get $state) (i32.const 128)) (local.get $arg2))
        (call $amstream_finish (i32.const 0) (i32.const 20)) (return)))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 40) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 20))
      (local.get $state) (local.get $arg3) (local.get $arg1) (local.get $old) (local.get $arg2)))
    (call $gs32 (i32.add (local.get $ctx) (i32.const 44)) (i32.const 6))
    (if (local.get $arg3)
      (then (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $arg3) (i32.const 1))
        (then (return)))))
    (call $webbrowser_view_advise_next (local.get $ctx)))
  ;; Stage 0: the new sink's AddRef has returned (or there is none): publish
  ;; it, then Release the former one (stage 1), then finish S_OK.
  (func $webbrowser_view_advise_next (param $ctx i32)
    (local $state i32) (local $old i32)
    (local.set $state (call $gl32 (i32.add (local.get $ctx) (i32.const 20))))
    (if (i32.eqz (call $gl32 (i32.add (local.get $ctx) (i32.const 8))))
      (then
        (call $gs32 (i32.add (local.get $state) (i32.const 120))
          (call $gl32 (i32.add (local.get $ctx) (i32.const 24))))
        (call $gs32 (i32.add (local.get $state) (i32.const 124))
          (select (call $gl32 (i32.add (local.get $ctx) (i32.const 28))) (i32.const 0)
            (call $gl32 (i32.add (local.get $ctx) (i32.const 24)))))
        (call $gs32 (i32.add (local.get $state) (i32.const 128))
          (select (call $gl32 (i32.add (local.get $ctx) (i32.const 36))) (i32.const 0)
            (call $gl32 (i32.add (local.get $ctx) (i32.const 24)))))
        (call $gs32 (i32.add (local.get $ctx) (i32.const 8)) (i32.const 1))
        (local.set $old (call $gl32 (i32.add (local.get $ctx) (i32.const 32))))
        (if (local.get $old)
          (then (if (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $old) (i32.const 2))
            (then (return)))))))
    (call $ole_guest_callback_finish (local.get $ctx) (i32.const 0)))
  ;; GetAdvise(this, pAspects, pAdvf, ppAdvSink): the sink comes back
  ;; AddRef'd through the shared GetClientSite completion (operation 2).
  (func $handle_WebBrowserViewObject_GetAdvise (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $sink i32) (local $ctx i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 20)) (return)))
    (local.set $sink (call $gl32 (i32.add (local.get $state) (i32.const 120))))
    (if (local.get $arg1)
      (then (call $gs32 (local.get $arg1) (call $gl32 (i32.add (local.get $state) (i32.const 124))))))
    (if (local.get $arg2)
      (then (call $gs32 (local.get $arg2) (call $gl32 (i32.add (local.get $state) (i32.const 128))))))
    (if (local.get $arg3) (then (call $gs32 (local.get $arg3) (i32.const 0))))
    (if (i32.or (i32.eqz (local.get $arg3)) (i32.eqz (local.get $sink)))
      (then (call $amstream_finish (i32.const 0) (i32.const 20)) (return)))
    (local.set $ctx (call $ole_guest_callback_context
      (i32.const 2) (i32.const 0) (call $gl32 (i32.load offset=16 (global.get $reg_base)))
      (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 20))
      (local.get $state) (local.get $sink) (local.get $arg3) (i32.const 0) (i32.const 0)))
    (drop (call $ole_guest_callback_invoke1 (local.get $ctx) (local.get $sink) (i32.const 1))))
  ;; Draw(this, dwDrawAspect, lindex, pvAspect, ptd, hdcTargetDev, hdcDraw,
  ;; lprcBounds, lprcWBounds, pfnContinue, dwContinue): the picture of a
  ;; blank document is its COLOR_WINDOW page, filled over lprcBounds on
  ;; hdcDraw. Only DVASPECT_CONTENT is drawn.
  (func $handle_WebBrowserViewObject_Draw (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $esp i32) (local $hdc i32) (local $rc i32)
    (local.set $esp (i32.load offset=16 (global.get $reg_base)))
    (local.set $hdc (call $gl32 (i32.add (local.get $esp) (i32.const 28))))
    (local.set $rc (call $gl32 (i32.add (local.get $esp) (i32.const 32))))
    (if (i32.ne (local.get $arg1) (i32.const 1))
      (then (call $amstream_finish (i32.const 0x8004006B) (i32.const 48)) (return))) ;; DV_E_DVASPECT
    (if (i32.or (i32.eqz (local.get $hdc)) (i32.eqz (local.get $rc)))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 48)) (return)))
    (drop (call $gdi_native_fill_rect (local.get $hdc)
      (call $gl32 (local.get $rc)) (call $gl32 (i32.add (local.get $rc) (i32.const 4)))
      (call $gl32 (i32.add (local.get $rc) (i32.const 8))) (call $gl32 (i32.add (local.get $rc) (i32.const 12)))
      (call $gdi_system_brush (i32.const 5)))) ;; COLOR_WINDOW
    (call $amstream_finish (i32.const 0) (i32.const 48)))
  ;; GetColorSet(this, aspect, lindex, pvAspect, ptd, hicTargetDev,
  ;; ppColorSet): no particular palette -- S_FALSE with NULL.
  (func $handle_WebBrowserViewObject_GetColorSet (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $out i32)
    (local.set $out (call $gl32 (i32.add (i32.load offset=16 (global.get $reg_base)) (i32.const 28))))
    (if (local.get $out) (then (call $gs32 (local.get $out) (i32.const 0))))
    (call $amstream_finish (i32.const 1) (i32.const 32)))
  ;; Freeze(this, aspect, lindex, pvAspect, pdwFreeze) / Unfreeze(this,
  ;; dwFreeze): the control does not support freezing its picture and says
  ;; E_NOTIMPL, the answer Wine's WebBrowser gives (its picture never
  ;; changes anyway).
  (func $handle_WebBrowserViewObject_Freeze (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (if (local.get $arg4) (then (call $gs32 (local.get $arg4) (i32.const 0))))
    (call $amstream_finish (i32.const 0x80004001) (i32.const 24)))
  (func $handle_WebBrowserViewObject_Unfreeze (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish (i32.const 0x80004001) (i32.const 12)))
  ;; IViewObject2::GetExtent(this, dwDrawAspect, lindex, ptd, lpsizel): the
  ;; HIMETRIC extent IOleObject keeps, for DVASPECT_CONTENT.
  (func $handle_WebBrowserViewObject_GetExtent (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eqz (local.get $arg4)))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 24)) (return)))
    (if (i32.ne (local.get $arg1) (i32.const 1))
      (then (call $amstream_finish (i32.const 0x8004006B) (i32.const 24)) (return)))
    (call $gs32 (local.get $arg4) (call $gl32 (i32.add (local.get $state) (i32.const 20))))
    (call $gs32 (i32.add (local.get $arg4) (i32.const 4)) (call $gl32 (i32.add (local.get $state) (i32.const 24))))
    (call $amstream_finish (i32.const 0) (i32.const 24)))

  ;; ---- IWebBrowser2 ----
  ;; VARIANT_BOOL properties kept in the state flags. Visible is only
  ;; recorded, as a control's is (its window follows the container, not this
  ;; property); Silent would suppress dialogs a document could raise.
  (func $webbrowser_get_bool (param $this i32) (param $out i32) (param $bit i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $this)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eqz (local.get $out)))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 12)) (return)))
    (call $gs16 (local.get $out)
      (select (i32.const 0xFFFF) (i32.const 0) (call $webbrowser_flag (local.get $state) (local.get $bit))))
    (call $amstream_finish (i32.const 0) (i32.const 12)))
  (func $webbrowser_put_bool (param $this i32) (param $value i32) (param $bit i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $this)))
    (if (i32.eqz (local.get $state))
      (then (call $amstream_finish (i32.const 0x8000FFFF) (i32.const 12)) (return)))
    (call $webbrowser_set_flag (local.get $state) (local.get $bit)
      (i32.ne (i32.and (local.get $value) (i32.const 0xFFFF)) (i32.const 0)))
    (call $amstream_finish (i32.const 0) (i32.const 12)))
  (func $handle_IWebBrowser2_get_Silent (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_get_bool (local.get $arg0) (local.get $arg1) (i32.const 1)))
  (func $handle_IWebBrowser2_put_Silent (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_put_bool (local.get $arg0) (local.get $arg1) (i32.const 1)))
  (func $handle_IWebBrowser2_get_Visible (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_get_bool (local.get $arg0) (local.get $arg1) (i32.const 2)))
  (func $handle_IWebBrowser2_put_Visible (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_put_bool (local.get $arg0) (local.get $arg1) (i32.const 2)))
  ;; Nothing ever loads, so the control is never busy.
  (func $handle_IWebBrowser2_get_Busy (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_get_bool (local.get $arg0) (local.get $arg1) (i32.const 0)))
  ;; READYSTATE_UNINITIALIZED until a navigation, READYSTATE_COMPLETE after.
  (func $handle_IWebBrowser2_get_ReadyState (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eqz (local.get $arg1)))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 12)) (return)))
    (call $gs32 (local.get $arg1) (call $gl32 (i32.add (local.get $state) (i32.const 12))))
    (call $amstream_finish (i32.const 0) (i32.const 12)))
  ;; A fresh BSTR the caller frees: the last navigated URL, or "" before any.
  (func $handle_IWebBrowser2_get_LocationURL (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $state i32) (local $copy i32)
    (local.set $state (call $webbrowser_state (local.get $arg0)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eqz (local.get $arg1)))
      (then (call $amstream_finish (i32.const 0x80004003) (i32.const 12)) (return)))
    (local.set $copy (call $webbrowser_bstr_dup (call $gl32 (i32.add (local.get $state) (i32.const 16)))))
    (call $gs32 (local.get $arg1) (local.get $copy))
    (call $amstream_finish (select (i32.const 0) (i32.const 0x8007000E) (local.get $copy)) (i32.const 12)))

  ;; A copy of one of our own BSTRs by its length prefix (layout of
  ;; $handle_SysAllocString); NULL copies as the empty string.
  (func $webbrowser_bstr_dup (param $src i32) (result i32)
    (local $nbytes i32) (local $alloc i32)
    (if (local.get $src)
      (then (local.set $nbytes (call $gl32 (i32.sub (local.get $src) (i32.const 4))))))
    (local.set $alloc (call $heap_alloc (i32.add (local.get $nbytes) (i32.const 6))))
    (if (i32.eqz (local.get $alloc)) (then (return (i32.const 0))))
    (call $gs32 (local.get $alloc) (local.get $nbytes))
    (if (local.get $nbytes)
      (then (memory.copy (call $g2w (i32.add (local.get $alloc) (i32.const 4)))
        (call $g2w (local.get $src)) (local.get $nbytes))))
    (call $gs16 (i32.add (i32.add (local.get $alloc) (i32.const 4)) (local.get $nbytes)) (i32.const 0))
    (i32.add (local.get $alloc) (i32.const 4)))

  ;; The BSTR a URL VARIANT carries: VT_BSTR, VT_BSTR|VT_BYREF, or a
  ;; VT_VARIANT|VT_BYREF pointing at one of those. -1 for anything else.
  (func $webbrowser_variant_bstr (param $var i32) (result i32)
    (local $vt i32) (local $p i32)
    (if (i32.eqz (local.get $var)) (then (return (i32.const -1))))
    (local.set $vt (call $gl16 (local.get $var)))
    (if (i32.eq (local.get $vt) (i32.const 0x400C)) ;; VT_BYREF | VT_VARIANT
      (then
        (local.set $var (call $gl32 (i32.add (local.get $var) (i32.const 8))))
        (if (i32.eqz (local.get $var)) (then (return (i32.const -1))))
        (local.set $vt (call $gl16 (local.get $var)))))
    (if (i32.eq (local.get $vt) (i32.const 8)) ;; VT_BSTR
      (then (return (call $gl32 (i32.add (local.get $var) (i32.const 8))))))
    (if (i32.eq (local.get $vt) (i32.const 0x4008)) ;; VT_BYREF | VT_BSTR
      (then
        (local.set $p (call $gl32 (i32.add (local.get $var) (i32.const 8))))
        (if (i32.eqz (local.get $p)) (then (return (i32.const -1))))
        (return (call $gl32 (local.get $p)))))
    (i32.const -1))

  ;; Navigation without an engine: the URL becomes LocationURL and the
  ;; navigation is complete at once (READYSTATE_COMPLETE). Flags, target
  ;; frame, post data and headers are accepted and not acted on; nothing is
  ;; fetched and the view stays blank.
  (func $webbrowser_navigate (param $this i32) (param $url i32)
    (local $state i32) (local $copy i32) (local $old i32)
    (local.set $state (call $webbrowser_state (local.get $this)))
    (if (i32.or (i32.eqz (local.get $state)) (i32.eq (local.get $url) (i32.const -1)))
      (then (call $amstream_finish (i32.const 0x80070057) (i32.const 28)) (return)))
    ;; Read the caller's URL up to its NUL, as the control does: callers pass
    ;; plain wide strings as often as SysAllocString'd ones, so its length
    ;; prefix is not to be trusted. NULL is the empty string.
    (local.set $copy (if (result i32) (local.get $url)
      (then (call $ole_font_bstr_dup (local.get $url)))
      (else (call $webbrowser_bstr_dup (i32.const 0)))))
    (if (i32.eqz (local.get $copy))
      (then (call $amstream_finish (i32.const 0x8007000E) (i32.const 28)) (return)))
    (local.set $old (call $gl32 (i32.add (local.get $state) (i32.const 16))))
    (if (local.get $old) (then (call $heap_free (i32.sub (local.get $old) (i32.const 4)))))
    (call $gs32 (i32.add (local.get $state) (i32.const 16)) (local.get $copy))
    (call $gs32 (i32.add (local.get $state) (i32.const 12)) (i32.const 4)) ;; READYSTATE_COMPLETE
    (call $amstream_finish (i32.const 0) (i32.const 28)))
  ;; Navigate(this, BSTR URL, VARIANT* Flags, TargetFrameName, PostData, Headers)
  (func $handle_IWebBrowser2_Navigate (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_navigate (local.get $arg0) (local.get $arg1)))
  ;; Navigate2(this, VARIANT* URL, VARIANT* Flags, TargetFrameName, PostData, Headers)
  (func $handle_IWebBrowser2_Navigate2 (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $webbrowser_navigate (local.get $arg0) (call $webbrowser_variant_bstr (local.get $arg1))))

  ;; ---- IPersistStreamInit ----
  ;; A blank control never changes its persistent state: S_FALSE.
  (func $handle_WebBrowserPersistStreamInit_IsDirty (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish (i32.const 1) (i32.const 8)))
  (func $handle_WebBrowserPersistStreamInit_InitNew (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (local $entry i32)
    (local.set $entry (call $dx_from_this (local.get $arg0)))
    (if (local.get $entry)
      (then (store.field DxObject flags (local.get $entry)
        (i32.or (load.field DxObject flags (local.get $entry)) (i32.const 1)))))
    (call $amstream_finish (i32.const 0) (i32.const 8)))

  ;; ---- IOleControl ----
  ;; Also FreezeEvents: ambient properties only matter to a rendered document,
  ;; and a control that fires no events has nothing to hold back.
  (func $handle_WebBrowserOleControl_OnAmbientPropertyChange (param $arg0 i32) (param $arg1 i32) (param $arg2 i32) (param $arg3 i32) (param $arg4 i32) (param $name_ptr i32)
    (call $amstream_finish (i32.const 0) (i32.const 12)))

  ;; Still fail-fast (rows alias $handle_ftm_unimplemented, which crashes with
  ;; the method's own name): IOleObject Set/GetMoniker, InitFromData,
  ;; GetClipboardData, EnumVerbs, Update, IsUpToDate, GetUserType,
  ;; SetColorScheme; IPersistStreamInit Load/Save/GetSizeMax; IOleControl
  ;; GetControlInfo/OnMnemonic; IOleInPlaceObject ContextSensitiveHelp and
  ;; ReactivateAndUndo; IDispatch and every IWebBrowser2 member not above.
