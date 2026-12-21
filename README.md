# VELTRIX

**Engineered for independence.**

VELTRIX is an experimental, Rust-first browser project. The initial release contains:
- a Tauri 2 desktop shell for Windows and Linux;
- a Rust browser core with tab/navigation state;
- an independent HTML parsing prototype.

## Important architecture note

The Tauri window uses the platform WebView to render the *browser interface only*. The project does **not** yet have a standards-compliant web page renderer. VELTRIX Engine is being built independently; until its layout, painting, networking and JavaScript components mature, ordinary websites cannot be rendered by the custom engine.

## Requirements

- Rust stable + Cargo
- Node.js 20.19+ or 22.12+
- npm
- Tauri 2 platform prerequisites

Linux additionally requires the Tauri/WebKitGTK development packages for your distribution. See:
https://tauri.app/start/prerequisites/

## Run

```bash
npm install
npm run tauri dev
```

Build:

```bash
npm run tauri build
```

## Workspace

- `apps/browser/src-tauri`: Tauri desktop host
- `apps/browser/src`: React + TypeScript browser chrome
- `crates/veltrix-core`: browser state and navigation model
- `crates/veltrix-engine`: first independent HTML tokenizer/parser prototype

## Roadmap

1. Stabilize the desktop shell and tab model.
2. Implement URL parsing, HTTP(S), resource loading and origin/security policy.
3. Build DOM and CSSOM.
4. Implement style calculation, layout, painting and compositing.
5. Integrate a JavaScript runtime and browser APIs incrementally.
6. Replace the temporary platform-WebView page path with the VELTRIX renderer as it becomes capable.

A modern browser engine is a large standards and security project. This repository is a clean foundation, not a claim of full web compatibility.


## Native page views (experimental)

The browser UI now creates one native Tauri child WebView per tab. On Windows this uses WebView2, so sites that block iframe embedding (for example Google) can load normally. Each tab's view is hidden/shown rather than destroyed when switching tabs. Child WebViews are an unstable Tauri 2 API and are enabled with the `unstable` Cargo feature. This is a practical browser shell milestone, not the independent VELTRIX HTML/CSS/JS engine. Popup routing into tabs and full browser-grade process isolation are not implemented yet.


## Native WebView stability update

WebView creation now runs through an async Tauri command because WebView2 initialization from a synchronous command can deadlock on Windows. Page load/title events are forwarded to the UI, and `window.open`/`target=_blank` requests are routed to the browser tab system. This remains an experimental browser shell on Tauri WebView2, not the independent VELTRIX rendering engine.


## Current browser-shell milestone

This source tree is a Tauri 2 desktop browser shell. Website rendering is delegated to
the operating system webview (WebView2 on Windows); `veltrix-engine` is still an
independent HTML-inspection prototype, not a production HTML/CSS/JavaScript engine.

Implemented in this milestone:
- Native child webviews per tab, with show/hide when switching tabs.
- Address/search navigation, reload, back/forward, and home/new-tab flow.
- `window.open` / target-blank requests routed into a new VELTRIX tab.
- Local browser history and bookmarks stored in the app webview's local storage.
- A settings/status surface and an action to open the operating system Downloads folder.

Known limitations:
- Downloads are not yet intercepted or managed by an in-app download manager; the
  Downloads button opens the operating system Downloads folder.
- History entries currently store the navigated URL as their title; richer page-title
  metadata and visit grouping remain future work.
- Cookies, profiles, permissions, private browsing, password management, sync,
  extensions, and a production-grade independent rendering engine are not implemented.
- Google and other providers may restrict authentication in embedded webviews. VELTRIX
  does not attempt to bypass those restrictions.

Build verification in this environment:
- TypeScript/TSX syntax transpilation passed.
- JSON and TOML configuration parsing passed.
- Full `npm run build` and Rust/Tauri compilation could not be completed here because
  package installation did not finish and the Rust toolchain is unavailable in this
  environment. Run the Windows build commands in the project directory before treating
  this archive as a verified release.
