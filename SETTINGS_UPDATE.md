# VELTRIX Browser — Settings update

This update builds on the SQLite storage version.

## Added
- RU/EN language preference persisted in SQLite (`settings` table).
- Custom accent color persisted in SQLite and applied to active tabs/sidebar selection.
- Download behavior preference (`ask` / `automatic`) persisted in SQLite.
- Default download folder text preference persisted in SQLite.

## Important scope note
The download settings are preferences only at this stage. The native download pipeline, folder picker, and actual "ask where to save" behavior are part of the upcoming Download Center implementation. The current toolbar download button still opens the system Downloads folder.

## Verify
```powershell
npm install
npm run build
cargo test --workspace
npm run tauri dev
```
Open Settings, change language and accent color, close and reopen VELTRIX, and verify that the selections persist.
