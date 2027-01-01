//! One Gemma for the whole PC: two copies don't fit on most graphics cards. The app runs it, or the program that the
//! browser starts for the extension (browser.rs) while the app doesn't. Files in the app's folder say who has it and
//! where it answers. Only this Windows user can read them, as with everything in there.

use super::Connection;
use crate::speech::pause;
use std::fs::{self, File, TryLockError};
use std::io::{self, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Owner {
    /// It goes first: when it wants Gemma, the other gives it back.
    App,
    Browser,
}

#[derive(Clone)]
pub struct Share(PathBuf);

/// Gemma is this program's, until this is dropped or the program ends, however it ends.
pub struct Held {
    lock: File,
    connection: PathBuf,
}

impl Held {
    /// Lets the others use Gemma too.
    pub fn publish(&self, connection: &Connection) -> io::Result<()> {
        // Written beside it first, so nobody reads half of it.
        let new = self.connection.with_extension("new");
        let mut options = File::options();
        options.create(true).truncate(true).write(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(&new)?.write_all(&serde_json::to_vec(connection)?)?;
        fs::rename(&new, &self.connection)
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.connection);
        let _ = self.lock.unlock();
    }
}

impl Share {
    /// `folder` is the app's own. Not Gemma's in it, which can be deleted.
    pub fn new(folder: PathBuf) -> Self {
        Share(folder)
    }

    fn file(&self, owner: Owner, kind: &str) -> PathBuf {
        let name = match owner {
            Owner::App => "app",
            Owner::Browser => "browser",
        };
        self.0.join(format!("gemma-{name}.{kind}"))
    }

    /// None while another program has it.
    pub async fn take(&self, owner: Owner) -> io::Result<Option<Held>> {
        fs::create_dir_all(&self.0)?;
        let lock = File::options().create(true).truncate(false).write(true).open(self.file(owner, "lock"))?;
        // Who looks whether it's taken holds it for a moment.
        for _ in 0..10 {
            match lock.try_lock() {
                Ok(()) => {
                    let held = Held { lock, connection: self.file(owner, "json") };
                    // Left by a program that crashed.
                    let _ = fs::remove_file(&held.connection);
                    return Ok(Some(held));
                }
                Err(TryLockError::WouldBlock) => pause(Duration::from_millis(30)).await,
                Err(TryLockError::Error(error)) => return Err(error),
            }
        }
        Ok(None)
    }

    pub fn taken(&self, owner: Owner) -> bool {
        let Ok(lock) = File::open(self.file(owner, "lock")) else { return false };
        match lock.try_lock_shared() {
            Ok(()) => {
                let _ = lock.unlock();
                false
            }
            Err(TryLockError::WouldBlock) => true,
            Err(TryLockError::Error(_)) => false,
        }
    }

    /// Where that owner's Gemma answers, if it's loaded.
    pub fn connection(&self, owner: Owner) -> Option<Connection> {
        let connection = serde_json::from_slice(&fs::read(self.file(owner, "json")).ok()?).ok()?;
        // Looked at last: what's left of a program that crashed names an address that may be another program's by now.
        self.taken(owner).then_some(connection)
    }

    pub async fn wait_until_free(&self, owner: Owner, patience: Duration) {
        let started = Instant::now();
        while self.taken(owner) && started.elapsed() < patience {
            pause(Duration::from_millis(50)).await;
        }
    }

    /// Tells the owner that someone else still asks its Gemma.
    pub fn note_use(&self) {
        let path = self.0.join("gemma-used");
        let _ = File::options().create(true).truncate(false).write(true).open(path).and_then(|file| file.set_modified(SystemTime::now()));
    }

    pub fn used_within(&self, time: Duration) -> bool {
        let used = fs::metadata(self.0.join("gemma-used")).and_then(|file| file.modified());
        used.is_ok_and(|used| used.elapsed().is_ok_and(|ago| ago < time))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_owner_at_a_time_who_says_where_it_answers() {
        let folder = std::env::temp_dir().join(format!("glossa-gemma-share-{}", std::process::id()));
        let share = Share::new(folder.clone());
        tauri::async_runtime::block_on(async {
            assert!(!share.taken(Owner::App));
            let held = share.take(Owner::App).await.unwrap().unwrap();
            assert!(share.taken(Owner::App) && !share.taken(Owner::Browser));
            assert!(share.take(Owner::App).await.unwrap().is_none());
            assert!(share.connection(Owner::App).is_none(), "it's still loading");
            held.publish(&Connection { url: "http://127.0.0.1:1/v1".into(), key: "k".into(), slow: true }).unwrap();
            assert_eq!(share.connection(Owner::App).unwrap().key, "k");
            // As if the program had crashed: the file stays, the lock doesn't.
            let text = fs::read(folder.join("gemma-app.json")).unwrap();
            drop(held);
            assert!(!folder.join("gemma-app.json").exists());
            fs::write(folder.join("gemma-app.json"), text).unwrap();
            assert!(share.connection(Owner::App).is_none());
            let _held = share.take(Owner::App).await.unwrap().unwrap();
            assert!(share.connection(Owner::App).is_none(), "an old address came back");
        });
        assert!(!share.used_within(Duration::from_secs(60)));
        share.note_use();
        assert!(share.used_within(Duration::from_secs(60)));
        fs::remove_dir_all(&folder).unwrap();
    }
}
