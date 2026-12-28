//! The ground of a see-through window: Liquid Glass on macOS 26 and later, the blur of the system before that.
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{msg_send, sel, MainThreadMarker};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSGlassEffectView, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
    NSVisualEffectView, NSWindowOrderingMode,
};

/// Call it right after the window is built: WebKit reads the setting when it parses the styles of the page.
pub(crate) fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: Tauri hands out its live WKWebView, which is an NSView, on the main thread.
        let view = unsafe { &*webview.inner().cast::<NSView>() };
        unsafe {
            let configuration: *mut AnyObject = msg_send![view, configuration];
            let preferences: *mut AnyObject = msg_send![configuration, preferences];
            use_system_appearance(preferences);
            use_system_appearance(webview.inner().cast());
        }
        let Some(parent) = (unsafe { view.superview() }) else { return };
        let ground = ground(mtm);
        ground.setFrame(parent.bounds());
        ground.setAutoresizingMask(
            NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
        );
        parent.addSubview_positioned_relativeTo(&ground, NSWindowOrderingMode::Below, Some(view));
    })
}

/// Lets the page draw system glass with `-apple-visual-effect`. A private setting of WebKit, so ask first.
unsafe fn use_system_appearance(object: *mut AnyObject) {
    let known: bool = msg_send![object, respondsToSelector: sel!(_setUseSystemAppearance:)];
    if known {
        let _: () = msg_send![object, _setUseSystemAppearance: true];
    }
}

fn ground(mtm: MainThreadMarker) -> objc2::rc::Retained<NSView> {
    if AnyClass::get(c"NSGlassEffectView").is_some() {
        let glass = NSGlassEffectView::new(mtm);
        // The window rounds its corners itself.
        glass.setCornerRadius(0.0);
        return glass.into_super();
    }
    let blur = NSVisualEffectView::new(mtm);
    blur.setMaterial(NSVisualEffectMaterial::UnderWindowBackground);
    blur.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    blur.into_super()
}
