//! Moves the window by hand while a drag region is pressed on macOS.
//!
//! Since macOS 27.2, AppKit refuses `performWindowDragWithEvent`, which Tauri's
//! `start_dragging` relies on: it logs "Window move completed without beginning"
//! and the window stays put, in a stock Tauri app too
//! (<https://github.com/microsoft/vscode/issues/350518>). So the app follows the
//! mouse itself: a local event monitor remembers each left press, the page arms it
//! when the press landed on a drag region, and every drag event after that moves
//! the window until the button is released.

#[cfg(target_os = "macos")]
mod imp {
    use std::cell::Cell;
    use std::ptr::NonNull;
    use std::sync::Once;

    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventType, NSWindow, NSWindowStyleMask};
    use objc2_foundation::NSPoint;

    #[derive(Clone, Copy)]
    struct Press {
        window: isize,
        /// The press point from the window's bottom-left corner, so the window
        /// keeps the same spot under the mouse wherever the drag goes.
        dx: f64,
        dy: f64,
        armed: bool,
    }

    thread_local! {
        static PRESS: Cell<Option<Press>> = const { Cell::new(None) };
    }

    /// Installs the app-wide mouse monitor once. Must run on the main thread.
    pub fn install() {
        static INSTALL: Once = Once::new();
        INSTALL.call_once(|| {
            let block = RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
                // SAFETY: AppKit hands the monitor a valid event on the main thread.
                follow(unsafe { event.as_ref() });
                event.as_ptr()
            });
            let mask = NSEventMask::LeftMouseDown
                | NSEventMask::LeftMouseDragged
                | NSEventMask::LeftMouseUp;
            // SAFETY: on the main thread; the monitor lives as long as the app, so it
            // is never removed and the returned token is deliberately leaked.
            let monitor =
                unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &block) };
            std::mem::forget(monitor);
        });
    }

    fn follow(event: &NSEvent) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        match event.r#type() {
            NSEventType::LeftMouseDown => {
                let press = event.window(mtm).map(|window| {
                    let at = event.locationInWindow();
                    Press {
                        window: window.windowNumber(),
                        dx: at.x,
                        dy: at.y,
                        armed: false,
                    }
                });
                PRESS.set(press);
            }
            NSEventType::LeftMouseDragged => {
                let Some(press) = PRESS.get().filter(|p| p.armed) else {
                    return;
                };
                let Some(window) = event
                    .window(mtm)
                    .filter(|w| w.windowNumber() == press.window)
                else {
                    return;
                };
                if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
                    return;
                }
                let mouse = NSEvent::mouseLocation();
                window.setFrameOrigin(NSPoint::new(mouse.x - press.dx, mouse.y - press.dy));
            }
            _ => PRESS.set(None),
        }
    }

    /// Arms the current press if it is still held in `ns_window`. Main thread only.
    pub fn arm(ns_window: &NSWindow) {
        let held = NSEvent::pressedMouseButtons() & 1 != 0;
        let number = ns_window.windowNumber();
        if let Some(press) = PRESS.get().filter(|p| held && p.window == number) {
            PRESS.set(Some(Press {
                armed: true,
                ..press
            }));
        }
    }
}

/// Installs the mouse monitor that window drags rely on. Call once from setup.
pub fn install(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        if let Err(e) = app.run_on_main_thread(imp::install) {
            eprintln!("[agent-terminal] window drag monitor failed: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Starts a window drag for the press the page just received on a drag region.
#[tauri::command]
pub fn arm_window_drag(window: tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            let Ok(ns_window) = target.ns_window() else {
                return;
            };
            // SAFETY: Tauri's handle is the window's NSWindow, used on the main thread.
            imp::arm(unsafe { &*(ns_window as *const objc2_app_kit::NSWindow) });
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.start_dragging();
    }
}
