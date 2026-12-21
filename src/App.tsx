import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft, ArrowRight, RotateCw, ShieldCheck, Plus, X,
  Star, Clock3, Download, Settings2, Search, Command,
  PanelLeft, Globe2, Sparkles, LoaderCircle, Home, Trash2, ExternalLink, Bookmark, History
} from "lucide-react";

type Tab = { id: number; title: string; url: string; created: boolean };
type Visit = { title: string; url: string; visitedAt: number };
type SavedPage = { title: string; url: string; savedAt: number };
type Panel = "browser" | "history" | "bookmarks" | "settings";
const initialTab: Tab = { id: 1, title: "New Tab", url: "", created: false };

function normalizeAddress(value: string) {
  const input = value.trim();
  if (!input) return "";
  if (/^(https?:\/\/)/i.test(input)) return input;
  if (/^(about:blank)$/i.test(input)) return input;
  if (input.includes(" ") || !input.includes(".")) {
    return `https://www.google.com/search?q=${encodeURIComponent(input)}`;
  }
  return `https://${input}`;
}

function pageLabel(id: number) {
  return `page-${id}`;
}

export default function App() {
  const [tabs, setTabs] = useState<Tab[]>([initialTab]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const [activeId, setActiveId] = useState(1);
  const [address, setAddress] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>("browser");
  const [history, setHistory] = useState<Visit[]>(() => {
    try { return JSON.parse(localStorage.getItem("veltrix.history") || "[]") as Visit[]; } catch { return []; }
  });
  const [bookmarks, setBookmarks] = useState<SavedPage[]>(() => {
    try { return JSON.parse(localStorage.getItem("veltrix.bookmarks") || "[]") as SavedPage[]; } catch { return []; }
  });
  const creatingViewsRef = useRef<Set<number>>(new Set());
  const addressRef = useRef<HTMLInputElement>(null);
  const pageSlotRef = useRef<HTMLDivElement>(null);
  const nextTabIdRef = useRef(2);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const active = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? tabs[0], [tabs, activeId]);

  useEffect(() => {
    document.getElementById("boot-screen")?.classList.add("boot-screen-hidden");
    const timer = window.setTimeout(() => document.getElementById("boot-screen")?.remove(), 450);
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") {
        event.preventDefault();
        addressRef.current?.focus();
        addressRef.current?.select();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "t") {
        event.preventDefault();
        addTab();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w") {
        event.preventDefault();
        closeTab(activeId);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r") {
        event.preventDefault();
        reload();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [activeId, tabs]);

  useEffect(() => {
    let unlistenLoad: (() => void) | undefined;
    let unlistenTitle: (() => void) | undefined;
    let unlistenPopup: (() => void) | undefined;
    let disposed = false;

    void listen<{ label: string; url: string; event: string }>("veltrix-page-load", (event) => {
      const payload = event.payload;
      const id = Number(payload.label.replace("page-", ""));
      if (payload.event.includes("Finished")) {
        if (id === activeIdRef.current) {
          setLoading(false);
          setAddress(payload.url);
        }
        setTabs(current => current.map(tab =>
          tab.id === id ? { ...tab, url: payload.url } : tab
        ));
        setHistory(current => {
          const next = [{ title: payload.url, url: payload.url, visitedAt: Date.now() }, ...current.filter(item => item.url !== payload.url)].slice(0, 500);
          localStorage.setItem("veltrix.history", JSON.stringify(next));
          return next;
        });
      }
    }).then(fn => { if (disposed) fn(); else unlistenLoad = fn; });

    void listen<{ label: string; title: string }>("veltrix-page-title", (event) => {
      const id = Number(event.payload.label.replace("page-", ""));
      setTabs(current => current.map(tab =>
        tab.id === id ? { ...tab, title: event.payload.title || tab.title } : tab
      ));
    }).then(fn => { if (disposed) fn(); else unlistenTitle = fn; });

    void listen<{ source: string; url: string }>("veltrix-new-tab-request", (event) => {
      const id = nextTabIdRef.current++;
      const url = event.payload.url;
      setTabs(current => [...current, { id, title: "Loading…", url, created: false }]);
      setActiveId(id);
      setAddress(url);
      setLoading(true);
      setError("");
    }).then(fn => { if (disposed) fn(); else unlistenPopup = fn; });

    return () => {
      disposed = true;
      unlistenLoad?.();
      unlistenTitle?.();
      unlistenPopup?.();
    };
  }, []);

  // Keep each native WebView alive. Switching tabs only hides/shows child views;
  // it does not recreate the document or reset its in-page state.
  useEffect(() => {
    let cancelled = false;
    const syncViews = async () => {
      const slot = pageSlotRef.current;
      if (!slot) return;
      const rect = slot.getBoundingClientRect();
      const bounds = {
        x: rect.left,
        y: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      };

      for (const tab of tabs) {
        if (panel !== "browser") {
          if (tab.created) await invoke("hide_page", { label: pageLabel(tab.id) }).catch(() => {});
          continue;
        }
        if (!tab.url) {
          if (tab.created) {
            await invoke("hide_page", { label: pageLabel(tab.id) }).catch(() => {});
          }
          continue;
        }

        if (!tab.created) {
          if (creatingViewsRef.current.has(tab.id)) continue;
          creatingViewsRef.current.add(tab.id);
          try {
            await invoke("create_page_view", {
              label: pageLabel(tab.id),
              url: tab.url,
              ...bounds,
            });
            if (!tabsRef.current.some(item => item.id === tab.id)) {
              await invoke("close_page", { label: pageLabel(tab.id) }).catch(() => {});
              continue;
            }
            setTabs(current => current.map(item =>
              item.id === tab.id ? { ...item, created: true } : item
            ));
            if (cancelled) return;
          } catch (e) {
            if (!cancelled) setError(String(e));
            continue;
          } finally {
            creatingViewsRef.current.delete(tab.id);
          }
        }

        if (tab.id === activeId) {
          await invoke("set_page_bounds", { label: pageLabel(tab.id), ...bounds }).catch(() => {});
          await invoke("show_page", { label: pageLabel(tab.id) }).catch(() => {});
        } else {
          await invoke("hide_page", { label: pageLabel(tab.id) }).catch(() => {});
        }
      }
    };
    void syncViews();
    return () => { cancelled = true; };
  }, [tabs, activeId, sidebar, panel]);

  useEffect(() => {
    const slot = pageSlotRef.current;
    if (!slot) return;
    const observer = new ResizeObserver(() => {
      if (!active?.created) return;
      const rect = slot.getBoundingClientRect();
      void invoke("set_page_bounds", {
        label: pageLabel(active.id),
        x: rect.left, y: rect.top,
        width: Math.max(1, rect.width), height: Math.max(1, rect.height),
      }).catch(() => {});
    });
    observer.observe(slot);
    return () => observer.disconnect();
  }, [active?.id, active?.created, sidebar]);

  function addTab() {
    const id = nextTabIdRef.current++;
    setTabs(current => [...current, { id, title: "New Tab", url: "", created: false }]);
    setActiveId(id);
    setAddress("");
    setLoading(false);
    setError("");
  }

  async function closeTab(id: number) {
    const target = tabs.find(tab => tab.id === id);
    if (target?.created) {
      await invoke("close_page", { label: pageLabel(id) }).catch(() => {});
    }
    creatingViewsRef.current.delete(id);
    if (tabs.length === 1) {
      const replacementId = nextTabIdRef.current++;
      setTabs([{ id: replacementId, title: "New Tab", url: "", created: false }]);
      setActiveId(replacementId); setAddress(""); setLoading(false); setError("");
      return;
    }
    const next = tabs.filter(tab => tab.id !== id);
    setTabs(next);
    if (activeId === id) {
      const replacement = next[next.length - 1];
      setActiveId(replacement.id);
      setAddress(replacement.url);
      setLoading(false);
      setError("");
    }
  }

  async function navigate(raw: string) {
    const url = normalizeAddress(raw);
    if (!url || !active) return;
    setError("");
    setLoading(true);
    let title = "Loading…";
    try { title = new URL(url).hostname || "VELTRIX"; } catch {}
    const existing = active.created;
    setTabs(current => current.map(tab =>
      tab.id === activeId ? { ...tab, title, url } : tab
    ));
    setAddress(url);
    try {
      if (existing) {
        await invoke("navigate_page", { label: pageLabel(activeId), url });
      }
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }

  async function reload() {
    if (!active?.created) return;
    setLoading(true);
    await invoke("reload_page", { label: pageLabel(active.id) })
      .catch(e => setError(String(e)));
  }

  async function goBack() {
    if (!active?.created) return;
    await invoke("back_page", { label: pageLabel(active.id) }).catch(e => setError(String(e)));
  }

  async function goForward() {
    if (!active?.created) return;
    await invoke("forward_page", { label: pageLabel(active.id) }).catch(e => setError(String(e)));
  }

  async function goHome() {
    if (active?.created) {
      await invoke("close_page", { label: pageLabel(active.id) }).catch(() => {});
    }
    setTabs(current => current.map(tab =>
      tab.id === activeId ? { ...tab, title: "New Tab", url: "", created: false } : tab
    ));
    setAddress("");
    setLoading(false);
    setError("");
  }

  function toggleBookmark() {
    if (!active?.url) return;
    const exists = bookmarks.some(item => item.url === active.url);
    const next = exists
      ? bookmarks.filter(item => item.url !== active.url)
      : [{ title: active.title || active.url, url: active.url, savedAt: Date.now() }, ...bookmarks];
    setBookmarks(next);
    localStorage.setItem("veltrix.bookmarks", JSON.stringify(next));
  }

  function openSavedPage(url: string) {
    setPanel("browser");
    setAddress(url);
    void navigate(url);
  }

  function clearHistory() {
    setHistory([]);
    localStorage.removeItem("veltrix.history");
  }

  function clearBookmarks() {
    setBookmarks([]);
    localStorage.removeItem("veltrix.bookmarks");
  }

  return (
    <main className="window">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">VX</div>
          <div className="brand-name">VELTRIX<span> BROWSER</span></div>
        </div>
        <div className="window-label">ENGINEERED FOR INDEPENDENCE</div>
        <div className="top-actions">
          <button className="icon-button" title="Toggle sidebar" onClick={() => setSidebar(!sidebar)}><PanelLeft size={16}/></button>
          <button className="icon-button" title="Settings" onClick={() => setPanel(panel === "settings" ? "browser" : "settings")}><Settings2 size={16}/></button>
        </div>
      </header>

      <section className="tabbar">
        <div className="tabs">
          {tabs.map(tab => (
            <button key={tab.id} className={`tab ${tab.id === activeId ? "active" : ""}`}
              onClick={() => { setActiveId(tab.id); setAddress(tab.url); setLoading(false); setError(""); }}>
              <Globe2 size={14}/><span>{tab.title}</span>
              <span className="tab-close" onClick={event => { event.stopPropagation(); void closeTab(tab.id); }}><X size={12}/></span>
            </button>
          ))}
          <button className="new-tab" title="New tab" onClick={addTab}><Plus size={15}/></button>
        </div>
        <div className="tab-spacer"/>
        <div className="window-controls"><span/><span/><span/></div>
      </section>

      <section className="toolbar">
        <div className="nav-actions">
          <button className="icon-button" title="Back" onClick={goBack}><ArrowLeft size={17}/></button>
          <button className="icon-button" title="Forward" onClick={goForward}><ArrowRight size={17}/></button>
          <button className="icon-button" title="Reload" onClick={reload}><RotateCw size={15}/></button>
          <button className="icon-button" title="Home" onClick={() => { void goHome(); }}><Home size={15}/></button>
        </div>
        <form className="address-wrap" onSubmit={event => { event.preventDefault(); void navigate(address); }}>
          {loading ? <LoaderCircle className="secure-icon spin" size={16}/> : <ShieldCheck className="secure-icon" size={16}/>}
          <input ref={addressRef} value={address} onChange={event => setAddress(event.target.value)}
            placeholder="Search or enter an address" spellCheck={false}/>
          <span className="shortcut"><Command size={11}/> L</span>
        </form>
        <div className="toolbar-actions">
          <button className={`icon-button ${active?.url && bookmarks.some(item => item.url === active.url) ? "saved" : ""}`} title="Save bookmark" onClick={toggleBookmark} disabled={!active?.url}><Star size={16}/></button>
          <button className="icon-button" title="Open downloads folder" onClick={() => void invoke("open_downloads_folder").catch(e => setError(String(e)))}><Download size={16}/></button>
        </div>
      </section>

      {loading && <div className="load-progress"><span/></div>}
      <div className="content">
        {sidebar && <aside className="sidebar">
          <button className={`side-item ${panel === "browser" ? "selected" : ""}`} onClick={() => setPanel("browser")}><Globe2 size={16}/> Browser</button>
          <button className={`side-item ${panel === "history" ? "selected" : ""}`} onClick={() => setPanel("history")}><Clock3 size={16}/> History</button>
          <button className={`side-item ${panel === "bookmarks" ? "selected" : ""}`} onClick={() => setPanel("bookmarks")}><Star size={16}/> Bookmarks</button>
          <button className={`side-item ${panel === "settings" ? "selected" : ""}`} onClick={() => setPanel("settings")}><Settings2 size={16}/> Settings</button>
        </aside>}
        <section className="page">
          {panel === "history" && <section className="library-panel">
            <div className="library-heading"><div><span className="eyebrow">YOUR ACTIVITY</span><h2>History</h2></div><button className="subtle-button" onClick={clearHistory} disabled={!history.length}><Trash2 size={14}/> Clear history</button></div>
            {history.length ? <div className="library-list">{history.map((item, index) => <button className="library-entry" key={`${item.url}-${index}`} onClick={() => openSavedPage(item.url)}><History size={15}/><span><strong>{item.title}</strong><small>{item.url} · {new Date(item.visitedAt).toLocaleString()}</small></span><ExternalLink size={14}/></button>)}</div> : <div className="empty-state">No browsing history yet.</div>}
          </section>}
          {panel === "bookmarks" && <section className="library-panel">
            <div className="library-heading"><div><span className="eyebrow">YOUR LIBRARY</span><h2>Bookmarks</h2></div><button className="subtle-button" onClick={clearBookmarks} disabled={!bookmarks.length}><Trash2 size={14}/> Clear bookmarks</button></div>
            {bookmarks.length ? <div className="library-list">{bookmarks.map(item => <button className="library-entry" key={item.url} onClick={() => openSavedPage(item.url)}><Bookmark size={15}/><span><strong>{item.title}</strong><small>{item.url}</small></span><ExternalLink size={14}/></button>)}</div> : <div className="empty-state">No bookmarks yet. Save a page with the star button.</div>}
          </section>}
          {panel === "settings" && <section className="library-panel">
            <div className="library-heading"><div><span className="eyebrow">PREFERENCES</span><h2>Settings</h2></div></div>
            <div className="settings-card"><strong>VELTRIX Browser</strong><p>Native desktop shell powered by Tauri 2 and the platform webview runtime.</p><div className="settings-row"><span>Browsing history</span><span>{history.length} entries</span></div><div className="settings-row"><span>Bookmarks</span><span>{bookmarks.length} saved</span></div><div className="settings-row"><span>Page rendering engine</span><span>System WebView</span></div><p className="settings-note">Some websites may restrict embedded webviews. VELTRIX does not bypass those restrictions.</p></div>
          </section>}
          <div ref={pageSlotRef} className={`webview-slot ${panel !== "browser" ? "webview-slot-hidden" : ""}`}>
            {!active?.url && (
              <div className="hero">
                <div className="hero-symbol">VX</div>
                <div className="eyebrow"><span/> VELTRIX BROWSER / BUILD 0003</div>
                <h1>Beyond the<br/><em>ordinary.</em></h1>
                <p className="hero-copy">A new foundation for the open web.<br/>Designed with precision. Engineered in Rust.</p>
                <form className="hero-search" onSubmit={event => { event.preventDefault(); void navigate(address); }}>
                  <Search size={18}/>
                  <input value={address} onChange={event => setAddress(event.target.value)}
                    placeholder="Search the web or enter a URL"/>
                  <button type="submit">Explore <ArrowRight size={15}/></button>
                </form>
                <div className="quick-links">
                  <span>YOUR WORKSPACE</span>
                  <button onClick={() => setPanel("history")}><Clock3 size={14}/> Recent activity</button>
                  <button onClick={() => setPanel("bookmarks")}><Star size={14}/> Saved pages</button>
                  <button onClick={() => setPanel("settings")}><Sparkles size={14}/> Engine status</button>
                </div>
              </div>
            )}
            {error && <div className="browser-error">Не удалось открыть страницу: {error}</div>}
          </div>
          <footer className="statusbar">
            <span><span className="status-dot"/> {loading ? "LOADING PAGE…" : "VELTRIX CORE INITIALIZED"}</span>
            <span>NATIVE WEBVIEW2 · ENGINE IN DEVELOPMENT</span>
          </footer>
        </section>
      </div>
    </main>
  );
}
