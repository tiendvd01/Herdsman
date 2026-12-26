//! Keeps the keys of the user from programs that rewrite them, as macOS does for a password field. While a key is a
//! command, as in the normal mode of Vim, a program such as OpenKey would turn `w` into `ư`.

use std::sync::atomic::{AtomicBool, Ordering};

static ON: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn EnableSecureEventInput() -> i32;
    fn DisableSecureEventInput() -> i32;
}

/// Holds for all apps, also while this one is in the background, so it has to end before that.
#[tauri::command]
pub fn secure_input(on: bool) {
    // macOS counts the calls.
    if ON.swap(on, Ordering::Relaxed) == on {
        return;
    }
    #[cfg(target_os = "macos")]
    unsafe {
        if on { EnableSecureEventInput() } else { DisableSecureEventInput() };
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn IsSecureEventInputEnabled() -> u8;
    }

    #[test]
    fn leaves_macos_as_it_was_however_often_it_is_turned_on() {
        let enabled = || unsafe { IsSecureEventInputEnabled() } != 0;
        // Another app can have it on.
        let before = enabled();
        secure_input(true);
        secure_input(true);
        assert!(enabled());
        secure_input(false);
        assert_eq!(enabled(), before);
        secure_input(false);
        assert_eq!(enabled(), before);
    }
}
