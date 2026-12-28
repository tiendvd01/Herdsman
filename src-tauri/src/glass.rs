//! The ground of a see-through window: Liquid Glass on macOS 26 and later, the blur of the system before that.
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
use objc2::{class, msg_send, sel, MainThreadMarker};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSGlassEffectView, NSView, NSVisualEffectBlendingMode, NSVisualEffectMaterial,
    NSVisualEffectView, NSWindowOrderingMode,
};
use objc2_foundation::{ns_string, NSArray, NSNumber};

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

/// The radius of the blur of the ground, which is 4 in macOS 26; `None` gives it back to the system. Glass has no public
/// setting for it, so this reaches into its layers, and changes nothing where they are not as expected.
#[tauri::command]
pub fn window_blur(window: tauri::WebviewWindow, radius: Option<f64>) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        // SAFETY: Tauri hands out its live WKWebView, which is an NSView, on the main thread.
        let Some(parent) = (unsafe { (*webview.inner().cast::<NSView>()).superview() }) else { return };
        let Some(class) = AnyClass::get(c"NSGlassEffectView") else { return };
        let Some(glass) = parent.subviews().iter().find(|view| view.isKindOfClass(class)) else { return };
        // The layers come with the first layout, which a hidden window did not have yet.
        glass.layoutSubtreeIfNeeded();
        unsafe {
            let layer: Option<Retained<AnyObject>> = msg_send![&glass, layer];
            let Some(backdrop) = layer.and_then(|layer| backdrop(layer)) else { return };
            let key = ns_string!("herdsman-blur");
            let Some(radius) = radius.map(NSNumber::new_f64) else {
                let _: () = msg_send![&backdrop, removeAnimationForKey: key];
                return;
            };
            // The system writes its own radius again whenever the window changes, but an animation that stands still covers it.
            let path = ns_string!("filters.glassBackground.inputBlurRadius");
            let hold: Retained<AnyObject> = msg_send![class!(CABasicAnimation), animationWithKeyPath: path];
            let _: () = msg_send![&hold, setFromValue: &*radius];
            let _: () = msg_send![&hold, setToValue: &*radius];
            let _: () = msg_send![&hold, setFillMode: ns_string!("forwards")];
            let _: () = msg_send![&hold, setRemovedOnCompletion: false];
            let _: () = msg_send![&backdrop, addAnimation: &*hold, forKey: key];
        }
    })
}

/// The layer that draws what is behind the glass, with its filter.
unsafe fn backdrop(layer: Retained<AnyObject>) -> Option<Retained<AnyObject>> {
    if layer.class().name() == c"CABackdropLayer" {
        return Some(layer);
    }
    let sublayers: Option<Retained<NSArray>> = msg_send![&layer, sublayers];
    sublayers?.iter().find_map(|layer| backdrop(layer))
}

fn ground(mtm: MainThreadMarker) -> Retained<NSView> {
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
