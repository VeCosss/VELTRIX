import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft, ArrowRight, RotateCw, ShieldCheck, Plus, X,
  Star, Clock3, Download, Settings2, Search, Command,
  PanelLeft, Globe2, Sparkles, LoaderCircle, Home, Trash2, ExternalLink, Bookmark, History
} from "lucide-react";

type Tab = { id: number; title: string; url: string; created: boolean };
type BrowserSession = {tabs: {id: number; title: string; url: string | null; loading: boolean;}[]; active_tab: number | null;};
type Visit = { title: string; url: string; visitedAt: number };
type SavedPage = { title: string; url: string; savedAt: number };
type Panel = "browser" | "history" | "bookmarks" | "settings" | "downloads";
type DownloadRecord = {id:string;url:string;fileName:string;destination:string;status:string;downloaded:number;total:number|null;speed:number;error:string|null;createdAt:number;updatedAt:number};
type Language = "en" | "ru";
type DownloadMode = "ask" | "automatic";
type ThemeMode = "dark" | "light" | "custom";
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
  const [sessionReady, setSessionReady] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>("browser");
  const [history, setHistory] = useState<Visit[]>([]);
  const [bookmarks, setBookmarks] = useState<SavedPage[]>([]);
  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [language, setLanguage] = useState<Language>("en");
  const [accentColor, setAccentColor] = useState("#aeb8c7");
  const [downloadMode, setDownloadMode] = useState<DownloadMode>("ask");
  const [downloadFolder, setDownloadFolder] = useState("");
  const [themeMode, setThemeMode] = useState<ThemeMode>("dark");
  const [themeBackground, setThemeBackground] = useState("#090b10");
  const [themeSurface, setThemeSurface] = useState("#151c27");
  const [themeText, setThemeText] = useState("#e8ebf2");
  const [cornerRadius, setCornerRadius] = useState(12);
  const [transparency, setTransparency] = useState(0);
  const [animations, setAnimations] = useState(true);
  const [settingsReady, setSettingsReady] = useState(false);
  const creatingViewsRef = useRef<Set<number>>(new Set());
  const addressRef = useRef<HTMLInputElement>(null);
  const pageSlotRef = useRef<HTMLDivElement>(null);
  const nextTabIdRef = useRef(2);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const active = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? tabs[0], [tabs, activeId]);
  
  useEffect(() => {
    let alive = true;
    const refresh = () => { void invoke<DownloadRecord[]>("list_downloads").then(items => { if (alive) setDownloads(items); }).catch(e => setError(String(e))); };
    refresh();
    const unlisten = listen("veltrix://download-progress", () => refresh());
    return () => { alive = false; void unlisten.then(fn => fn()); };
  }, []);
  async function beginDownload() {
    const url = downloadUrl.trim(); if (!url) return;
    try {
      const folder = downloadFolder.trim() || `${(window as any).__TAURI__ ? "" : ""}`;
      const target = folder ? `${folder.replace(/[\\/]$/, "")}${folder.includes("\\") ? "\\" : "/"}` : "";
      await invoke("start_download", { url, destination: target }); setDownloadUrl("");
      setDownloads(await invoke<DownloadRecord[]>("list_downloads"));
    } catch (e) { setError(String(e)); }
  }
  async function downloadAction(action:"pause_download"|"resume_download"|"cancel_download"|"retry_download", id:string) {
    try { await invoke(action,{id}); setDownloads(await invoke<DownloadRecord[]>("list_downloads")); } catch(e) { setError(String(e)); }
  }

  // Load browser library data from the native SQLite database.
  useEffect(() => {
    let cancelled = false;

    async function loadLibrary() {
      try {
        let [storedHistory, storedBookmarks] = await Promise.all([
          invoke<Visit[]>("list_history"),
          invoke<SavedPage[]>("list_bookmarks"),
        ]);

        // Import data from the old localStorage-based build once, then retire it.
        if (storedHistory.length === 0) {
          try {
            const legacy = JSON.parse(localStorage.getItem("veltrix.history") || "[]") as Visit[];
            for (const visit of legacy) {
              await invoke("add_history_entry", { visit });
            }
            if (legacy.length) storedHistory = await invoke<Visit[]>("list_history");
            localStorage.removeItem("veltrix.history");
          } catch (migrationError) {
            console.warn("VELTRIX history migration skipped:", migrationError);
          }
        }

        if (storedBookmarks.length === 0) {
          try {
            const legacy = JSON.parse(localStorage.getItem("veltrix.bookmarks") || "[]") as SavedPage[];
            for (const page of legacy) {
              await invoke("save_bookmark", { page });
            }
            if (legacy.length) storedBookmarks = await invoke<SavedPage[]>("list_bookmarks");
            localStorage.removeItem("veltrix.bookmarks");
          } catch (migrationError) {
            console.warn("VELTRIX bookmark migration skipped:", migrationError);
          }
        }

        if (!cancelled) {
          setHistory(storedHistory);
          setBookmarks(storedBookmarks);
        }
      } catch (loadError) {
        console.error("VELTRIX library database load failed:", loadError);
      }
    }

    void loadLibrary();
    return () => { cancelled = true; };
  }, []);

  // Load persisted preferences from SQLite.
  useEffect(() => {
    let cancelled = false;
    async function loadPreferences() {
      try {
        const [storedLanguage, storedAccent, storedMode, storedFolder, storedTheme, storedBackground, storedSurface, storedText, storedRadius, storedTransparency, storedAnimations] = await Promise.all([
          invoke<string | null>("get_setting", { key: "language" }),
          invoke<string | null>("get_setting", { key: "accentColor" }),
          invoke<string | null>("get_setting", { key: "downloadMode" }),
          invoke<string | null>("get_setting", { key: "downloadFolder" }),
          invoke<string | null>("get_setting", { key: "themeMode" }),
          invoke<string | null>("get_setting", { key: "themeBackground" }),
          invoke<string | null>("get_setting", { key: "themeSurface" }),
          invoke<string | null>("get_setting", { key: "themeText" }),
          invoke<string | null>("get_setting", { key: "cornerRadius" }),
          invoke<string | null>("get_setting", { key: "transparency" }),
          invoke<string | null>("get_setting", { key: "animations" }),
        ]);
        if (cancelled) return;
        if (storedLanguage === "ru" || storedLanguage === "en") setLanguage(storedLanguage);
        if (storedAccent && /^#[0-9a-fA-F]{6}$/.test(storedAccent)) setAccentColor(storedAccent);
        if (storedMode === "ask" || storedMode === "automatic") setDownloadMode(storedMode);
        if (storedFolder) setDownloadFolder(storedFolder);
        if (storedTheme === "dark" || storedTheme === "light" || storedTheme === "custom") setThemeMode(storedTheme);
        if (storedBackground && /^#[0-9a-fA-F]{6}$/.test(storedBackground)) setThemeBackground(storedBackground);
        if (storedSurface && /^#[0-9a-fA-F]{6}$/.test(storedSurface)) setThemeSurface(storedSurface);
        if (storedText && /^#[0-9a-fA-F]{6}$/.test(storedText)) setThemeText(storedText);
        if (storedRadius && Number.isFinite(Number(storedRadius))) setCornerRadius(Math.min(24, Math.max(4, Number(storedRadius))));
        if (storedTransparency && Number.isFinite(Number(storedTransparency))) setTransparency(Math.min(30, Math.max(0, Number(storedTransparency))));
        if (storedAnimations === "true" || storedAnimations === "false") setAnimations(storedAnimations === "true");
      } catch (preferenceError) {
        console.error("VELTRIX preferences could not be loaded:", preferenceError);
      } finally {
        if (!cancelled) setSettingsReady(true);
      }
    }
    void loadPreferences();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.vxTheme = themeMode;
    root.dataset.vxMotion = animations ? "on" : "off";
    root.style.setProperty("--vx-accent", accentColor);
    root.style.setProperty("--vx-custom-bg", themeBackground);
    root.style.setProperty("--vx-custom-panel", themeSurface);
    root.style.setProperty("--vx-custom-text", themeText);
    root.style.setProperty("--vx-radius", `${cornerRadius}px`);
    root.style.setProperty("--vx-transparency", `${transparency}%`);
  }, [themeMode, accentColor, themeBackground, themeSurface, themeText, cornerRadius, transparency, animations]);

  async function savePreference(key: string, value: string) {
    try {
      await invoke("set_setting", { key, value });
    } catch (preferenceError) {
      console.error(`VELTRIX preference ${key} could not be saved:`, preferenceError);
      setError(String(preferenceError));
    }
  }

  const ru = language === "ru";

  // Restore the previous browser session before synchronizing React state.
  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      try {
        const snapshot = await invoke<BrowserSession>("restore_browser_session");

        if (cancelled || !snapshot.tabs.length) return;

        const restoredTabs: Tab[] = snapshot.tabs.map(tab => ({
          id: tab.id,
          title: tab.title || "New Tab",
          url: tab.url || "",
          created: false,
        }));

        const restoredActive =
          snapshot.active_tab ?? restoredTabs[restoredTabs.length - 1].id;

        nextTabIdRef.current = Math.max(
          2,
          ...restoredTabs.map(tab => tab.id + 1)
        );

        setTabs(restoredTabs);
        setActiveId(restoredActive);

        const selected = restoredTabs.find(tab => tab.id === restoredActive);
        setAddress(selected?.url || "");
        setLoading(false);
      } catch (error) {
        console.error("VELTRIX session restoration failed:", error);
      } finally {
        if (!cancelled) setSessionReady(true);
      }
    }

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, []);
  
  useEffect(() => {
    if (!sessionReady) return;

    const coreTabs = tabs.map(tab => ({
      id: tab.id,
      title: tab.title,
      url: tab.url || null,
      loading: tab.id === activeId && loading,
    }));

    void invoke("sync_browser_tabs", {
      tabs: coreTabs,
      activeTab: activeId,
    }).catch(error => {
      console.error("VELTRIX Core synchronization failed:", error);
    });
  }, [tabs, activeId, loading, sessionReady]);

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
        const visit: Visit = { title: payload.url, url: payload.url, visitedAt: Date.now() };
        void invoke("add_history_entry", { visit }).catch(error =>
          console.error("VELTRIX could not save history entry:", error)
        );
        setHistory(current => [visit, ...current.filter(item => item.url !== payload.url)].slice(0, 500));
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
    void invoke("set_active_tab", { id }).catch(() => {});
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

  async function toggleBookmark() {
    if (!active?.url) return;
    const existing = bookmarks.some(item => item.url === active.url);
    if (existing) {
      await invoke("delete_bookmark", { url: active.url });
      setBookmarks(current => current.filter(item => item.url !== active.url));
    } else {
      const page: SavedPage = {
        title: active.title || active.url,
        url: active.url,
        savedAt: Date.now(),
      };
      await invoke("save_bookmark", { page });
      setBookmarks(current => [page, ...current.filter(item => item.url !== page.url)]);
    }
  }

  function openSavedPage(url: string) {
    setPanel("browser");
    setAddress(url);
    void navigate(url);
  }

  async function clearHistory() {
    await invoke("clear_history");
    setHistory([]);
  }

  async function clearBookmarks() {
    await invoke("clear_bookmarks");
    setBookmarks([]);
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
          <button className="icon-button" title={ru ? "Показать боковую панель" : "Toggle sidebar"} onClick={() => setSidebar(!sidebar)}><PanelLeft size={16}/></button>
          <button className="icon-button" title={ru ? "Настройки" : "Settings"} onClick={() => setPanel(panel === "settings" ? "browser" : "settings")}><Settings2 size={16}/></button>
        </div>
      </header>

      <section className="tabbar">
        <div className="tabs">
          {tabs.map(tab => (
            <button key={tab.id} className={`tab ${tab.id === activeId ? "active" : ""}`}
              onClick={() => {
                  setActiveId(tab.id);
                  void invoke("set_active_tab", { id: tab.id }).catch(console.error);
                  setAddress(tab.url);
                  setLoading(false);
                  setError("");
                }}>
              <Globe2 size={14}/><span>{tab.title}</span>
              <span className="tab-close" onClick={event => { event.stopPropagation(); void closeTab(tab.id); }}><X size={12}/></span>
            </button>
          ))}
          <button className="new-tab" title={ru ? "Новая вкладка" : "New tab"} onClick={addTab}><Plus size={15}/></button>
        </div>
        <div className="tab-spacer"/>
        <div className="window-controls"><span/><span/><span/></div>
      </section>

      <section className="toolbar">
        <div className="nav-actions">
          <button className="icon-button" title={ru ? "Назад" : "Back"} onClick={goBack}><ArrowLeft size={17}/></button>
          <button className="icon-button" title={ru ? "Вперёд" : "Forward"} onClick={goForward}><ArrowRight size={17}/></button>
          <button className="icon-button" title={ru ? "Обновить" : "Reload"} onClick={reload}><RotateCw size={15}/></button>
          <button className="icon-button" title={ru ? "Домой" : "Home"} onClick={() => { void goHome(); }}><Home size={15}/></button>
        </div>
        <form className="address-wrap" onSubmit={event => { event.preventDefault(); void navigate(address); }}>
          {loading ? <LoaderCircle className="secure-icon spin" size={16}/> : <ShieldCheck className="secure-icon" size={16}/>}
          <input ref={addressRef} value={address} onChange={event => setAddress(event.target.value)}
            placeholder={ru ? "Поиск или адрес сайта" : "Search or enter an address"} spellCheck={false}/>
          <span className="shortcut"><Command size={11}/> L</span>
        </form>
        <div className="toolbar-actions">
          <button className={`icon-button ${active?.url && bookmarks.some(item => item.url === active.url) ? "saved" : ""}`} title={ru ? "Добавить в закладки" : "Save bookmark"} onClick={toggleBookmark} disabled={!active?.url}><Star size={16}/></button>
          <button className="icon-button" title={ru ? "Открыть папку загрузок" : "Open downloads folder"} onClick={() => setPanel(panel === "downloads" ? "browser" : "downloads")}><Download size={16}/></button>
        </div>
      </section>

      {loading && <div className="load-progress"><span/></div>}
      <div className="content">
        {sidebar && <aside className="sidebar">
          <button className={`side-item ${panel === "browser" ? "selected" : ""}`} onClick={() => setPanel("browser")}><Globe2 size={16}/> {ru ? "Браузер" : "Browser"}</button>
          <button className={`side-item ${panel === "history" ? "selected" : ""}`} onClick={() => setPanel("history")}><Clock3 size={16}/> {ru ? "История" : "History"}</button>
          <button className={`side-item ${panel === "bookmarks" ? "selected" : ""}`} onClick={() => setPanel("bookmarks")}><Star size={16}/> {ru ? "Закладки" : "Bookmarks"}</button>
          <button className={`side-item ${panel === "downloads" ? "selected" : ""}`} onClick={() => setPanel("downloads")}><Download size={16}/> {ru ? "Загрузки" : "Downloads"}</button>
          <button className={`side-item ${panel === "settings" ? "selected" : ""}`} onClick={() => setPanel("settings")}><Settings2 size={16}/> {ru ? "Настройки" : "Settings"}</button>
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
          {panel === "downloads" && <section className="library-panel download-center">
            <div className="library-heading"><div><span className="eyebrow">VELTRIX TRANSFER MANAGER</span><h2>{ru ? "Центр загрузок" : "Download Center"}</h2></div><button className="subtle-button" onClick={() => void invoke("open_downloads_folder").catch(e=>setError(String(e)))}><ExternalLink size={14}/>{ru ? "Открыть папку" : "Open folder"}</button></div>
            <form className="download-add" onSubmit={e=>{e.preventDefault();void beginDownload();}}><input value={downloadUrl} onChange={e=>setDownloadUrl(e.target.value)} placeholder={ru ? "Вставьте прямую HTTP(S)-ссылку на файл" : "Paste a direct HTTP(S) file URL"}/><button type="submit" disabled={!downloadUrl.trim()}><Download size={15}/>{ru ? "Скачать" : "Download"}</button></form>
            <div className="download-summary"><div><strong>{downloads.filter(d=>["queued","running","paused"].includes(d.status)).length}</strong><span>{ru?"Активные":"Active"}</span></div><div><strong>{downloads.filter(d=>d.status==="completed").length}</strong><span>{ru?"Завершено":"Completed"}</span></div><div><strong>{downloads.filter(d=>d.status==="failed").length}</strong><span>{ru?"Ошибки":"Failed"}</span></div></div>
            <div className="download-list">{downloads.length ? downloads.map(d=><article className="download-entry" key={d.id}><div className="download-entry-main"><div className="download-file-icon"><Download size={17}/></div><div className="download-file-info"><strong>{d.fileName}</strong><small title={d.url}>{d.url}</small><div className="download-progress"><span style={{width:d.total?`${Math.min(100,d.downloaded/d.total*100)}%`:d.status==="completed"?"100%":"0%"}}/></div><small>{d.status.toUpperCase()} · {d.total?`${(d.downloaded/1048576).toFixed(1)} / ${(d.total/1048576).toFixed(1)} MB`: `${(d.downloaded/1048576).toFixed(1)} MB`} {d.speed?`· ${(d.speed/1048576).toFixed(2)} MB/s`:""}{d.error?` · ${d.error}`:""}</small></div></div><div className="download-actions">{d.status==="running"&&<button className="subtle-button" onClick={()=>void downloadAction("pause_download",d.id)}>{ru?"Пауза":"Pause"}</button>}{d.status==="paused"&&<button className="subtle-button" onClick={()=>void downloadAction("resume_download",d.id)}>{ru?"Продолжить":"Resume"}</button>}{["running","paused","queued"].includes(d.status)&&<button className="subtle-button" onClick={()=>void downloadAction("cancel_download",d.id)}>{ru?"Отмена":"Cancel"}</button>}{d.status==="failed"&&<button className="subtle-button" onClick={()=>void downloadAction("retry_download",d.id)}>{ru?"Повторить":"Retry"}</button>}</div></article>) : <div className="empty-state">{ru?"Загрузок пока нет. Добавьте прямую ссылку на файл.":"No downloads yet. Add a direct file URL to start."}</div>}</div>
          </section>}
          {panel === "settings" && <section className="library-panel">
            <div className="library-heading"><div><span className="eyebrow">{ru ? "ПАРАМЕТРЫ БРАУЗЕРА" : "BROWSER PREFERENCES"}</span><h2>{ru ? "Настройки" : "Settings"}</h2></div></div>
            <div className="settings-grid">
              <div className="settings-card">
                <strong>{ru ? "Язык интерфейса" : "Interface language"}</strong>
                <p>{ru ? "Выберите язык элементов управления VELTRIX." : "Choose the language used by VELTRIX controls."}</p>
                <div className="settings-control-row">
                  <button className={`choice-button ${language === "en" ? "choice-active" : ""}`} onClick={() => { setLanguage("en"); void savePreference("language", "en"); }}>English</button>
                  <button className={`choice-button ${language === "ru" ? "choice-active" : ""}`} onClick={() => { setLanguage("ru"); void savePreference("language", "ru"); }}>Русский</button>
                </div>
              </div>
              <div className="settings-card">
                <strong>{ru ? "Цвет акцента" : "Accent color"}</strong>
                <p>{ru ? "Настройте цвет выделения и активных элементов." : "Customize highlights and active interface elements."}</p>
                <label className="color-setting"><input type="color" value={accentColor} onChange={event => { setAccentColor(event.target.value); if (settingsReady) void savePreference("accentColor", event.target.value); }}/><span>{accentColor.toUpperCase()}</span></label>
              </div>
              <div className="settings-card theme-settings-card">
                <strong>{ru ? "Оформление" : "Appearance"}</strong>
                <p>{ru ? "Выберите готовую тему или настройте собственную палитру VELTRIX." : "Choose a preset or build your own VELTRIX color palette."}</p>
                <div className="settings-control-row theme-mode-row">
                  <button className={`choice-button ${themeMode === "dark" ? "choice-active" : ""}`} onClick={() => { setThemeMode("dark"); void savePreference("themeMode", "dark"); }}>{ru ? "Тёмная" : "Dark"}</button>
                  <button className={`choice-button ${themeMode === "light" ? "choice-active" : ""}`} onClick={() => { setThemeMode("light"); void savePreference("themeMode", "light"); }}>{ru ? "Светлая" : "Light"}</button>
                  <button className={`choice-button ${themeMode === "custom" ? "choice-active" : ""}`} onClick={() => { setThemeMode("custom"); void savePreference("themeMode", "custom"); }}>{ru ? "Своя" : "Custom"}</button>
                </div>
                <div className={`theme-custom-controls ${themeMode !== "custom" ? "theme-controls-disabled" : ""}`}>
                  <div className="theme-color-grid">
                    <label className="theme-color-field"><span>{ru ? "Фон" : "Background"}</span><input type="color" value={themeBackground} disabled={themeMode !== "custom"} onChange={event => { const value = event.target.value; setThemeBackground(value); if (settingsReady) void savePreference("themeBackground", value); }}/><code>{themeBackground.toUpperCase()}</code></label>
                    <label className="theme-color-field"><span>{ru ? "Панели" : "Surfaces"}</span><input type="color" value={themeSurface} disabled={themeMode !== "custom"} onChange={event => { const value = event.target.value; setThemeSurface(value); if (settingsReady) void savePreference("themeSurface", value); }}/><code>{themeSurface.toUpperCase()}</code></label>
                    <label className="theme-color-field"><span>{ru ? "Текст" : "Text"}</span><input type="color" value={themeText} disabled={themeMode !== "custom"} onChange={event => { const value = event.target.value; setThemeText(value); if (settingsReady) void savePreference("themeText", value); }}/><code>{themeText.toUpperCase()}</code></label>
                  </div>
                  <label className="setting-label theme-range-label">{ru ? "Скругление" : "Corner radius"}<span>{cornerRadius}px</span></label>
                  <input className="theme-range" type="range" min="4" max="24" value={cornerRadius} disabled={themeMode !== "custom"} onChange={event => { const value = Number(event.target.value); setCornerRadius(value); if (settingsReady) void savePreference("cornerRadius", String(value)); }}/>
                  <label className="setting-label theme-range-label">{ru ? "Прозрачность панелей" : "Panel transparency"}<span>{transparency}%</span></label>
                  <input className="theme-range" type="range" min="0" max="30" value={transparency} disabled={themeMode !== "custom"} onChange={event => { const value = Number(event.target.value); setTransparency(value); if (settingsReady) void savePreference("transparency", String(value)); }}/>
                </div>
                <label className="theme-toggle-row"><span>{ru ? "Плавные анимации интерфейса" : "Smooth interface animations"}</span><input type="checkbox" checked={animations} onChange={event => { const value = event.target.checked; setAnimations(value); void savePreference("animations", String(value)); }}/></label>
                <p className="settings-note">{ru ? "Изменения применяются сразу и сохраняются в SQLite." : "Changes apply instantly and are saved in SQLite."}</p>
              </div>
              <div className="settings-card">
                <strong>{ru ? "Загрузки" : "Downloads"}</strong>
                <p>{ru ? "Сохранённые предпочтения для будущего центра загрузок." : "Saved preferences for the upcoming download center."}</p>
                <label className="setting-label">{ru ? "Способ сохранения" : "Save behavior"}</label>
                <select className="settings-select" value={downloadMode} onChange={event => { const value = event.target.value as DownloadMode; setDownloadMode(value); void savePreference("downloadMode", value); }}>
                  <option value="ask">{ru ? "Всегда спрашивать, куда сохранить" : "Ask where to save each file"}</option>
                  <option value="automatic">{ru ? "Сохранять в папку по умолчанию" : "Save to default folder"}</option>
                </select>
                <label className="setting-label">{ru ? "Папка по умолчанию" : "Default folder"}</label>
                <input className="settings-text-input" value={downloadFolder} onChange={event => setDownloadFolder(event.target.value)} onBlur={() => { if (settingsReady) void savePreference("downloadFolder", downloadFolder.trim()); }} placeholder={ru ? "Например: D:\\Downloads" : "For example: D:\\Downloads"}/>
                <p className="settings-note">{ru ? "Эти параметры уже сохраняются. Реальный выбор папки и управление загрузками подключим в Download Center." : "These preferences are persisted. The actual folder picker and download controls will be connected in Download Center."}</p>
              </div>
              <div className="settings-card">
                <strong>{ru ? "Состояние браузера" : "Browser status"}</strong>
                <p>{ru ? "Основные данные хранятся локально в SQLite." : "Core browser data is stored locally in SQLite."}</p>
                <div className="settings-row"><span>{ru ? "История" : "Browsing history"}</span><span>{history.length}</span></div>
                <div className="settings-row"><span>{ru ? "Закладки" : "Bookmarks"}</span><span>{bookmarks.length}</span></div>
                <div className="settings-row"><span>{ru ? "Движок страниц" : "Page rendering engine"}</span><span>System WebView</span></div>
              </div>
            </div>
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
