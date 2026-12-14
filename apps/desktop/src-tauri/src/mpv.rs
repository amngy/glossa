//! The connection to mpv's JSON IPC: a Unix socket, or a named pipe on Windows. Lines go both ways
//! unchanged; the page speaks the protocol (src/mpv.ts).

use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

type Reader = Box<dyn AsyncRead + Send + Unpin>;
type Writer = Box<dyn AsyncWrite + Send + Unpin>;

#[derive(Default)]
pub struct Mpv {
    writer: Mutex<Option<Writer>>,
    /// Bumped on every connection, so an old reader that ends doesn't close the new one.
    generation: AtomicU64,
}

#[cfg(unix)]
async fn open(path: &str) -> std::io::Result<(Reader, Writer)> {
    let stream = tokio::net::UnixStream::connect(path).await?;
    let (reader, writer) = stream.into_split();
    Ok((Box::new(reader), Box::new(writer)))
}

#[cfg(windows)]
async fn open(path: &str) -> std::io::Result<(Reader, Writer)> {
    // Overlapped I/O, so a read waiting for mpv doesn't block writes on the same pipe.
    let pipe = tokio::net::windows::named_pipe::ClientOptions::new().open(path)?;
    let (reader, writer) = tokio::io::split(pipe);
    Ok((Box::new(reader), Box::new(writer)))
}

/// Connects to mpv. Its lines arrive as `mpv-line` events, and `mpv-closed` says the connection ended.
#[tauri::command]
pub async fn mpv_connect(app: AppHandle, state: State<'_, Mpv>, path: String) -> Result<(), String> {
    let (reader, writer) = open(&path).await.map_err(|e| e.to_string())?;
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    *state.writer.lock().await = Some(writer);
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = app.emit("mpv-line", line);
        }
        let state = app.state::<Mpv>();
        if state.generation.load(Ordering::SeqCst) == generation {
            *state.writer.lock().await = None;
            let _ = app.emit("mpv-closed", ());
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn mpv_send(state: State<'_, Mpv>, line: String) -> Result<(), String> {
    let mut guard = state.writer.lock().await;
    let writer = guard.as_mut().ok_or("Not connected to mpv.")?;
    writer.write_all(format!("{line}\n").as_bytes()).await.map_err(|e| e.to_string())?;
    writer.flush().await.map_err(|e| e.to_string())
}
