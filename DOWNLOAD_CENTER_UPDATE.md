# VELTRIX Download Center update

## Included
- Native Rust HTTP(S) transfer manager using `reqwest` blocking client.
- SQLite `downloads` table and commands to create/list/update/delete records.
- Progress events: `veltrix://download-progress` with byte counts, total size, speed and estimated remaining seconds.
- Download Center UI with direct URL input, active/history list, progress display, pause, resume, cancel and retry.
- Default destination: the user's Downloads directory; custom destination folder is read from the existing download-folder setting.

## Important scope
This implementation controls direct HTTP(S) transfers started in the Download Center. It does not yet intercept or unify downloads initiated internally by the embedded WebView (for example, authenticated browser pages), because Tauri's WebView download callback exposes request/finish notifications rather than a general streaming control interface. Those native WebView downloads still need a separate callback integration and cannot be promised pause/resume through this transfer manager.

Resume uses HTTP Range requests. If a server does not support byte ranges, the transfer restarts from the beginning after resume. Authentication cookies from the embedded WebView are not automatically copied into this standalone HTTP client.

## Build
Run `npm install`, `npm run build`, `cargo test --workspace`, and `npm run tauri build` on the development machine. This environment did not have Cargo and dependency installation timed out, so Rust compilation and the production frontend build have not been verified here.
