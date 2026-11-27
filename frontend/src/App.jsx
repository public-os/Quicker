import React, { useState, useRef } from "react";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000" ;

const DURATION_OPTS = [
  { label: "10 Min", value: "10min" },
  { label: "20 Min", value: "20min" },
  { label: "30 Min", value: "30min" },
  { label: "1 Hour", value: "1hour" },
  { label: "3 Hours", value: "3hour" },
  { label: "6 Hours", value: "6hour" },
  { label: "12 Hours", value: "12hour" },
  { label: "1 Day", value: "1day" },
];

function formatExpiry(iso) {
  const d = new Date(iso);
  return d.toLocaleString();
}

function formatBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}


// ── Countdown timer ──────────────────────────────────────────────────────────
function Countdown({ expiresAt }) {
  const [left, setLeft] = React.useState("");
  React.useEffect(() => {
    function tick() {
      const diff = new Date(expiresAt) - Date.now();
      if (diff <= 0) { setLeft("Expired"); return; }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setLeft(h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`);
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return <span>{left}</span>;
}

// ─────────────────────────────────────────────────────────────────────────────
export default function App() {
  // main tab: "upload" | "search"
  const [tab, setTab] = useState("upload");
  // upload mode: "file" | "text"
  const [mode, setMode] = useState("file");

  // file upload
  const [files, setFiles] = useState([]);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef();

  // text upload
  const [textContent, setTextContent] = useState("");

  // shared
  const [duration, setDuration] = useState("10min");
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [uploadErr, setUploadErr] = useState("");
  const [stopping, setStopping] = useState(false);
  const [stoppedNotice, setStoppedNotice] = useState("");

  // search
  const [code, setCode] = useState("");
  const [info, setInfo] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [shareModal, setShareModal] = useState(null);

  async function fetchInfo(q) {
    setSearching(true); setSearchErr(""); setInfo(null);
    try {
      const res = await fetch(`${API}/info/${q}`);
      if (!res.ok) { const j = await res.json(); throw new Error(j.detail || "Not found"); }
      setInfo(await res.json());
    } catch (err) {
      setSearchErr(err.message);
    } finally {
      setSearching(false);
    }
  }

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedCode = params.get("code")?.trim();
    if (sharedCode) {
      setTab("search");
      setCode(sharedCode);
      fetchInfo(sharedCode);
    }
  }, []);

  function addFiles(newFileList) {
    const incoming = Array.from(newFileList || []);
    if (!incoming.length) return;
    setFiles(prev => {
      const seen = new Set(prev.map(f => `${f.name}:${f.size}:${f.lastModified}`));
      const merged = [...prev];
      for (const f of incoming) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(f);
        }
      }
      return merged;
    });
  }

  function removeFile(idx) {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  }

  function uploadFilesWithProgress(formData) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API}/upload`);
      xhr.upload.onprogress = ev => {
        if (ev.lengthComputable) {
          setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || "{}"); } catch { }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new Error(data.detail || "Upload failed"));
        }
      };
      xhr.onerror = () => reject(new Error("Network error during upload"));
      xhr.send(formData);
    });
  }

  // ── Upload ────────────────────────────────────────────────────────────────
  async function handleUpload(e) {
    e.preventDefault();
    setUploadErr(""); setResult(null); setStoppedNotice("");

    if (mode === "file" && files.length === 0) { setUploadErr("Please choose at least one file."); return; }
    if (mode === "text" && !textContent.trim()) { setUploadErr("Please enter some text."); return; }

    setUploading(true);
    setUploadProgress(0);
    try {
      let data;
      if (mode === "file") {
        const fd = new FormData();
        files.forEach(f => fd.append("files", f));
        fd.append("duration", duration);
        data = await uploadFilesWithProgress(fd);
      } else {
        const res = await fetch(`${API}/upload-text`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: textContent, duration }),
        });
        if (!res.ok) { const j = await res.json(); throw new Error(j.detail || "Upload failed"); }
        data = await res.json();
      }
      setResult(data);
      setFiles([]);
      setTextContent("");
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      setUploadErr(err.message);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  function handleDrop(e) {
    e.preventDefault(); setDrag(false);
    if (e.dataTransfer.files?.length) {
      addFiles(e.dataTransfer.files);
      setMode("file");
    }
  }

  async function copyCode(c) {
    await navigator.clipboard.writeText(c);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function copyShareLink(c) {
    const url = `${window.location.origin}/?code=${c}`;
    const shareText = `Access my shared content on Quicker (Code: ${c})`;

    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Quicker Share",
          text: shareText,
          url,
        });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }

    setShareModal({ code: c, url, text: shareText });
  }

  async function copyModalLink(url) {
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  async function handleStopShare(targetCode) {
    setStopping(true);
    setUploadErr("");
    try {
      const res = await fetch(`${API}/upload/${targetCode}`, { method: "DELETE" });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.detail || "Could not stop sharing");
      }
      setResult(null);
      setShareModal(null);
      setStoppedNotice(`Sharing stopped. Code ${targetCode} has been deleted.`);
    } catch (err) {
      setUploadErr(err.message);
    } finally {
      setStopping(false);
    }
  }

  async function copySharedText(t) {
    await navigator.clipboard.writeText(t);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  }

  // ── Search ────────────────────────────────────────────────────────────────
  async function handleSearch(e) {
    e.preventDefault();
    const q = code.trim();
    if (!q) { setSearchErr("Enter a code."); return; }
    await fetchInfo(q);
  }

  function switchTab(t) {
    setTab(t); setResult(null); setInfo(null);
    setUploadErr(""); setSearchErr("");
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen overflow-x-hidden bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 text-white flex flex-col">

      {/* ── Header ── */}
      <header className="pt-8 pb-4 text-center select-none px-4">
        <h1 className="text-4xl sm:text-5xl font-extrabold text-white">
          Quicker
        </h1>
        <p className="mt-1 text-slate-400 text-xs sm:text-sm">Share anything. Set a timer. Auto-deletes.</p>
      </header>

      {/* ── Main Tabs ── */}
      <div className="flex justify-center gap-2 sm:gap-3 mb-5 px-4">
        {[
          {
            id: "upload",
            label: "Upload",
            icon: (
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            ),
          },
          {
            id: "search",
            label: "Access by Code",
            icon: (
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
              </svg>
            ),
          },
        ].map(({ id, label, icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => switchTab(id)}
            className={`px-4 sm:px-6 py-2 rounded-sm font-semibold text-xs sm:text-sm transition-all
        inline-flex items-center justify-center gap-2
        ${tab === id ? "bg-purple-600 shadow-lg shadow-purple-900 text-white" : "bg-white/10 hover:bg-white/20 text-white"}`}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </div>

      <main className="flex-1 flex justify-center px-4 pb-12">
        <div className="w-full max-w-lg">

          {/* ══════════════ UPLOAD TAB ══════════════ */}
          {tab === "upload" && (
            <form onSubmit={handleUpload} className="space-y-4">

              {/* Upload mode toggle */}
              <div className="flex rounded-xl overflow-hidden border border-white/15 bg-white/5">
                {[
                  { id: "file", label: "📁 File" },
                  { id: "text", label: "📝 Text" },
                ].map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => { setMode(id); setUploadErr(""); setResult(null); }}
                    className={`flex-1 py-2.5 text-sm font-semibold transition-all
                      ${mode === id ? "bg-purple-600 text-white" : "text-slate-400 hover:text-white hover:bg-white/10"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* ── FILE DROP ZONE ── */}
              {mode === "file" && (
                <div
                  onDragOver={e => { e.preventDefault(); setDrag(true); }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={handleDrop}
                  onClick={() => fileRef.current?.click()}
                  className={`cursor-pointer border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center transition-all
                    ${drag ? "border-purple-400 bg-purple-900/30" : "border-white/20 hover:border-purple-500 bg-white/5"}`}
                >
                  {files.length > 0 ? (
                    <div className="space-y-3 text-left" onClick={ev => ev.stopPropagation()}>
                      <div className="flex items-center justify-between text-xs text-slate-300">
                        <span className="font-semibold">
                          {files.length} {files.length === 1 ? "file" : "files"} selected ({formatBytes(files.reduce((sum, f) => sum + f.size, 0))})
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => fileRef.current?.click()}
                            className="text-purple-400 hover:underline font-medium"
                          >+ Add more</button>
                          <button
                            type="button"
                            onClick={() => { setFiles([]); if (fileRef.current) fileRef.current.value = ""; }}
                            className="text-red-400 hover:underline"
                          >Clear all</button>
                        </div>
                      </div>

                      <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                        {files.map((f, idx) => {
                          const fileKey = `${f.name}:${f.size}:${f.lastModified}`;
                          return (
                            <div
                              key={fileKey}
                              className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-medium text-xs sm:text-sm truncate text-white">{f.name}</p>
                                  <p className="text-[11px] text-slate-400">{formatBytes(f.size)}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeFile(idx)}
                                  aria-label={`Remove ${f.name}`}
                                  className="text-xs text-red-400 hover:text-red-300 px-1.5 py-0.5 rounded hover:bg-red-500/10 shrink-0"
                                >✕</button>
                              </div>

                              {uploading && (
                                <div className="space-y-1">
                                  <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all duration-300 bg-purple-500"
                                      style={{ width: `${uploadProgress}%` }}
                                    />
                                  </div>
                                  <div className="flex justify-between text-[10px] text-slate-400">
                                    <span>Uploading…</span>
                                    <span>{uploadProgress}%</span>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-4xl mb-2">☁️</p>
                      <p className="text-slate-300 text-sm sm:text-base">
                        Drag & drop or <span className="text-purple-400 underline">browse</span>
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Single or multiple files · Images · Videos · Audio · Docs</p>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={e => {
                      if (e.target.files?.length) addFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              )}

              {/* ── TEXT AREA ── */}
              {mode === "text" && (
                <div className="relative">
                  <textarea
                    value={textContent}
                    onChange={e => setTextContent(e.target.value)}
                    placeholder="Type or paste your text here…"
                    rows={8}
                    maxLength={50000}
                    className="w-full px-4 py-3 bg-white/5 border-2 border-white/20 focus:border-purple-500
                               rounded-2xl outline-none resize-none text-sm sm:text-base text-white
                               placeholder:text-slate-500 transition-all"
                  />
                  <span className="absolute bottom-3 right-4 text-xs text-slate-500">
                    {textContent.length}/50000
                  </span>
                </div>
              )}

              {/* ── Duration ── */}
              <div>
                <label className="block text-xs sm:text-sm font-medium text-slate-300 mb-2">⏱ Visible for</label>
                <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                  {DURATION_OPTS.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDuration(opt.value)}
                      className={`py-2 px-1 text-xs rounded-xl font-semibold transition-all
                        ${duration === opt.value
                          ? "bg-purple-600 shadow shadow-purple-800"
                          : "bg-white/10 hover:bg-white/20"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={uploading}
                className="w-full h-10 border hover:opacity-90 mt-6 mx-auto
             rounded-sm font-bold text-lg sm:text-lg shadow-lg
             disabled:opacity-60 transition-all
             flex items-center justify-center gap-2"
              >
                {uploading ? (
                  "Uploading…"
                ) : (
                  <>
                    <span>Share</span>
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <line x1="22" y1="2" x2="11" y2="13" />
                      <polygon points="22 2 15 22 11 13 2 9 22 2" />
                    </svg>
                  </>
                )}
              </button>

              {uploadErr && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-sm px-4 py-3 text-red-400 text-sm text-center">
                  ❌ {uploadErr}
                </div>
              )}

              {stoppedNotice && (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-sm px-4 py-3 text-emerald-300 text-sm text-center">
                  {stoppedNotice}
                </div>
              )}

              {/* ── Result card ── */}
              {result && (
                <div className="bg-white/10 backdrop-blur border border-white/20 rounded-2xl p-5 sm:p-6 text-center space-y-3">
                  <p className="text-slate-400 text-xs uppercase tracking-widest">Your Share Code</p>

                  <div className="text-5xl sm:text-6xl font-extrabold tracking-widest text-white select-all">
                    {result.code}
                  </div>

                  <div className="flex justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => copyCode(result.code)}
                      className={`text-xs px-4 py-1.5 rounded-lg font-semibold transition-all
    inline-flex items-center justify-center gap-1.5
    ${copied ? "bg-purple-700 text-white" : "bg-purple-700 hover:bg-purple-600 text-white"}`}
                    >
                      {copied ? (
                        <>
                          <svg
                            className="w-3.5 h-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          <span>Copied Code!</span>
                        </>
                      ) : (
                        <>
                          <svg
                            className="w-3.5 h-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                          </svg>
                          <span>Copy Code</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyShareLink(result.code)}
                      className={`text-xs px-4 py-1.5 rounded-lg font-semibold transition-all
    inline-flex items-center justify-center gap-1.5
    ${copiedLink ? "bg-green-600 text-white" : "bg-cyan-700 hover:bg-cyan-600 text-white"}`}
                    >
                      {copiedLink ? (
                        <>
                          <svg
                            className="w-3.5 h-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          <span>Link Copied!</span>
                        </>
                      ) : (
                        <>
                          <svg
                            className="w-3.5 h-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                          </svg>
                          <span>Share Link</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={stopping}
                      onClick={() => handleStopShare(result.code)}
                      className="text-xs px-4 py-1.5 rounded-lg font-semibold transition-all
    bg-red-600/80 hover:bg-red-600 text-white disabled:opacity-60
    inline-flex items-center justify-center gap-1.5"
                    >
                      <svg
                        className="w-3.5 h-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="5" y="5" width="14" height="14" rx="2" ry="2" />
                      </svg>
                      <span>{stopping ? "Stopping…" : "Stop"}</span>
                    </button>
                  </div>

                  <div className="text-xs text-slate-400 space-y-0.5">
                    <p>
                      <span className="font-medium text-white">
                        {result.kind === "multi" && result.files?.length
                          ? `${result.files.length} files uploaded`
                          : result.filename}
                      </span>
                    </p>
                    {result.kind === "multi" && result.files?.length > 0 && (
                      <p className="text-slate-400 truncate max-w-md mx-auto">
                        {result.files.map(f => f.filename).join(", ")}
                      </p>
                    )}
                    <p>
                      Expires in <span className="text-yellow-300 font-semibold">
                        <Countdown expiresAt={result.expires_at} />
                      </span>
                    </p>
                    <p className="text-slate-500">
                      {formatExpiry(result.expires_at)}
                    </p>
                  </div>

                  <p className="text-xs text-slate-500 pt-1">
                    Share this code — anyone can access your content before it expires
                  </p>
                </div>
              )}
            </form>
          )}

          {/* ══════════════ SEARCH TAB ══════════════ */}
          {tab === "search" && (
            <div className="space-y-4">
              <p className="text-center text-slate-400 text-sm">
                Enter the code to access shared content
              </p>

              <form onSubmit={handleSearch} className="flex flex-col sm:flex-row items-center gap-2.5 sm:gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={code}
                  onChange={e => setCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="Enter code…"
                  maxLength={6}
                  className="w-full min-w-0 sm:flex-1 px-4 h-11 bg-white/10 border border-white/20 rounded-sm
             outline-none focus:ring-2 focus:ring-white text-left
             tracking-widest font-bold
             placeholder:text-slate-500 placeholder:text-sm placeholder:tracking-normal"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="w-full sm:w-auto px-6 h-11 bg-purple-600 hover:bg-purple-700 rounded-sm
                   font-bold text-sm sm:text-base text-white disabled:opacity-60 transition-all whitespace-nowrap
                   flex items-center justify-center gap-2"
                >
                  {searching ? (
                    "…"
                  ) : (
                    <>
                      <svg
                        className="w-4 h-4 sm:w-5 sm:h-5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                      </svg>
                      <span>Search</span>
                    </>
                  )}
                </button>
              </form>

              {searchErr && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-sm px-4 py-3 text-red-400 text-sm text-center">
                  ❌ {searchErr}
                </div>
              )}

              {info && (
                <div className="bg-white/10 backdrop-blur border border-white/20 rounded-sm overflow-hidden">
                  {/* Info header */}
                  <div className="flex items-center gap-3 p-4 sm:p-5 border-b border-white/10">

                    <div className="min-w-0">
                      <p className="font-bold text-base sm:text-lg truncate">
                        {info.kind === "text"
                          ? "Shared Text"
                          : info.kind === "multi"
                            ? `${info.files?.length || 0} Files`
                            : info.filename}
                      </p>
                      <p className="text-xs text-slate-400">
                        {info.kind === "text"
                          ? "Plain Text"
                          : info.kind === "multi"
                            ? `Total ${formatBytes((info.files || []).reduce((s, f) => s + (f.size_bytes || 0), 0))}`
                            : info.mimetype}
                      </p>
                    </div>
                  </div>

                  {/* Text content preview for text shares */}
                  {info.kind === "text" && info.text_content != null && (
                    <div className="p-4 sm:p-5 pb-2">
                      <pre className="whitespace-pre-wrap break-words font-sans text-sm sm:text-base text-slate-100 bg-black/25 border border-white/10 rounded-sm p-3.5 max-h-72 overflow-y-auto select-all">
                        {info.text_content}
                      </pre>
                    </div>
                  )}

                  {/* Multi-file list */}
                  {info.kind === "multi" && info.files?.length > 0 && (
                    <div className="p-4 sm:p-5 pb-2 space-y-2 max-h-72 overflow-y-auto">
                      {info.files.map(f => (
                        <div
                          key={f.id}
                          className="flex items-center justify-between gap-3 bg-black/25 border border-white/10 rounded-sm px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white truncate">{f.filename}</p>
                            <p className="text-xs text-slate-400">{formatBytes(f.size_bytes)}</p>
                          </div>
                          <a
                            href={`${API}/fetch/${info.code}?file_id=${f.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 text-xs px-3 py-1.5 rounded-sm bg-purple-600 hover:bg-purple-500 font-semibold text-white transition-all"
                          >
                            View / Download
                          </a>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Expiry info */}
                  <div className="px-4 sm:px-5 py-3 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">⏳ Expires in</span>
                      <span className="font-semibold text-yellow-300">
                        <Countdown expiresAt={info.expires_at} />
                      </span>
                    </div>

                  </div>

                  {/* Action button */}
                  <div className="p-4 sm:p-5 pt-2">
                    {info.kind === "text" ? (
                      <button
                        type="button"
                        onClick={() => copySharedText(info.text_content || "")}
                        className={`w-full py-3 mx-auto rounded-sm font-bold text-sm sm:text-base transition-all
    flex items-center justify-center gap-2
    ${copiedText
                            ? "border text-white"
                            : "border text-white"}`}
                      >
                        {copiedText ? (
                          <>
                            <svg
                              className="w-5 h-5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            <span>Copied Text!</span>
                          </>
                        ) : (
                          <>
                            <svg
                              className="w-5 h-5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                            <span>Copy Text</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <a
                        href={`${API}/fetch/${info.code}`}
                        target="_blank"
                        rel="noreferrer"
                        className="w-52 py-3 border hover:opacity-90 mx-auto
             rounded-sm font-bold text-sm sm:text-base
             transition-all flex items-center justify-center gap-2"
                      >
                        <svg
                          className="w-5 h-5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                        <span>{info.kind === "multi" ? "Download All (.zip)" : "View / Download"}</span>
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </main>

      <footer className="text-center text-xs text-slate-700 pb-4 px-4">
        Files auto-delete when the timer expires · Powered by Neon + FastAPI
      </footer>

      {/* ── Fallback Share Apps Modal ── */}
      {shareModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShareModal(null)}
        >
          <div
            className="w-full max-w-sm bg-slate-900 border border-white/20 rounded-2xl p-5 space-y-4 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Share via Apps</h2>
              <button
                type="button"
                onClick={() => setShareModal(null)}
                className="text-slate-400 hover:text-white text-sm px-2 py-1 rounded-lg hover:bg-white/10"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-xs font-semibold">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`${shareModal.text} ${shareModal.url}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-green-600/20 border border-white/10 transition-all"
              >
                <span className="text-2xl">💬</span>
                <span>WhatsApp</span>
              </a>
              <a
                href={`https://t.me/share/url?url=${encodeURIComponent(shareModal.url)}&text=${encodeURIComponent(shareModal.text)}`}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-sky-600/20 border border-white/10 transition-all"
              >
                <span className="text-2xl">✈️</span>
                <span>Telegram</span>
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent("Quicker Share")}&body=${encodeURIComponent(`${shareModal.text}\n${shareModal.url}`)}`}
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-purple-600/20 border border-white/10 transition-all"
              >
                <span className="text-2xl">📧</span>
                <span>Email</span>
              </a>
              <a
                href={`sms:?body=${encodeURIComponent(`${shareModal.text} ${shareModal.url}`)}`}
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-emerald-600/20 border border-white/10 transition-all"
              >
                <span className="text-2xl">💭</span>
                <span>Messages</span>
              </a>
              <a
                href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareModal.text)}&url=${encodeURIComponent(shareModal.url)}`}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-slate-600/30 border border-white/10 transition-all"
              >
                <span className="text-2xl">𝕏</span>
                <span>X</span>
              </a>
              <button
                type="button"
                onClick={() => copyModalLink(shareModal.url)}
                className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-white/5 hover:bg-cyan-600/20 border border-white/10 transition-all"
              >
                <span className="text-2xl">{copiedLink ? "✅" : "🔗"}</span>
                <span>{copiedLink ? "Copied!" : "Copy Link"}</span>
              </button>
            </div>

            <div className="bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-300 truncate select-all">
              {shareModal.url}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
