//! The process-wide flag that says an app update owns the local runtime, so
//! Core lifecycle commands stand back until the update relaunches the app.

use super::update_error::{AppUpdateError, AppUpdateErrorCode as Code};

static RUNTIME_UPDATE_IN_PROGRESS: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub(crate) fn runtime_update_in_progress() -> bool {
    RUNTIME_UPDATE_IN_PROGRESS.load(std::sync::atomic::Ordering::SeqCst)
}

pub(super) struct RuntimeUpdateGuard {
    release_on_drop: bool,
}

impl RuntimeUpdateGuard {
    pub(super) fn enter() -> Result<Self, AppUpdateError> {
        RUNTIME_UPDATE_IN_PROGRESS
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::SeqCst,
                std::sync::atomic::Ordering::SeqCst,
            )
            .map_err(|_| AppUpdateError::new(Code::AlreadyWaiting))?;
        Ok(Self {
            release_on_drop: true,
        })
    }

    pub(super) fn wait_for_relaunch(&mut self) {
        self.release_on_drop = false;
    }
}

impl Drop for RuntimeUpdateGuard {
    fn drop(&mut self) {
        if self.release_on_drop {
            RUNTIME_UPDATE_IN_PROGRESS.store(false, std::sync::atomic::Ordering::SeqCst);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_gate_reopens_on_failure_and_stays_closed_until_successful_relaunch() {
        assert!(!runtime_update_in_progress());
        {
            let _guard = RuntimeUpdateGuard::enter().unwrap();
            assert!(runtime_update_in_progress());
            assert!(RuntimeUpdateGuard::enter().is_err());
        }
        assert!(!runtime_update_in_progress());
        let mut guard = RuntimeUpdateGuard::enter().unwrap();
        guard.wait_for_relaunch();
        drop(guard);
        assert!(runtime_update_in_progress());
        RUNTIME_UPDATE_IN_PROGRESS.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}
