import React, { Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import { NoteContext } from '../context/NoteContext';
import NoteEditor from '../components/editor/NoteEditor';
import AIPanel from '../components/llm/AIPanel';
/*
 * NoteGraph is lazy because it imports cytoscape (425 KB of the old 718 KB
 * bundle). It is already conditional on a note being selected, so on first
 * paint it is not rendered at all and the chunk is never requested.
 *
 * THE PAIRING MATTERS: App.jsx lazies GraphPage for the same reason, and
 * either one left as a static import puts cytoscape back in the main chunk for
 * everybody. If you make one of them eager again, the other stops buying
 * anything — check the build output rather than assuming.
 */
const NoteGraph = React.lazy(() => import('../components/graph/NoteGraph'));
import LinkedNotesPanel from '../components/editor/LinkedNotesPanel';
import ExportMenu from '../components/ExportMenu';
import SearchBar from '../components/search/SearchBar';
import SearchResults from '../components/search/SearchResults';
import TagInput from '../components/TagInput';
import VersionHistory from '../components/VersionHistory';
import api from '../api/axiosInstance';

// ── PDF text extraction using pdf.js from CDN ────────────────────────────────
async function extractTextFromPDF(file) {
  return new Promise((resolve, reject) => {
    const script = document.getElementById('pdfjs-script');
    const load = () => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const pdfjsLib = window['pdfjs-dist/build/pdf'];
          pdfjsLib.GlobalWorkerOptions.workerSrc =
            'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          const pdf = await pdfjsLib.getDocument({ data: e.target.result }).promise;
          let text = '';
          for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            text += content.items.map((item) => item.str).join(' ') + '\n';
          }
          resolve(text.trim());
        } catch (err) {
          reject(new Error('Could not read PDF: ' + err.message));
        }
      };
      reader.readAsArrayBuffer(file);
    };

    if (window['pdfjs-dist/build/pdf']) {
      load();
    } else {
      const s = document.createElement('script');
      s.id = 'pdfjs-script';
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = load;
      s.onerror = () => reject(new Error('Failed to load PDF.js'));
      document.head.appendChild(s);
    }
  });
}

// ── DOCX text extraction using mammoth from CDN ──────────────────────────────
async function extractTextFromDOCX(file) {
  return new Promise((resolve, reject) => {
    const load = () => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const result = await window.mammoth.extractRawText({
            arrayBuffer: e.target.result
          });
          resolve(result.value.trim());
        } catch (err) {
          reject(new Error('Could not read DOCX: ' + err.message));
        }
      };
      reader.readAsArrayBuffer(file);
    };

    if (window.mammoth) {
      load();
    } else {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js';
      s.onload = load;
      s.onerror = () => reject(new Error('Failed to load mammoth.js'));
      document.head.appendChild(s);
    }
  });
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Dashboard() {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const {
    notes, setNotes,
    selectedNote,
    starredIds, loading,
    selectNote, createNewNote, saveNote, removeNote, toggleStar,
    setSelectedNoteId
  } = useContext(NoteContext);

  const [editorText, setEditorText]         = useState('');
  const [editorDelta, setEditorDelta]       = useState(null);
  const [noteTitle, setNoteTitle]           = useState('');
  const [noteTags, setNoteTags]             = useState([]);
  const [saving, setSaving]                 = useState(false);
  const [importing, setImporting]           = useState(false);
  const [hoveredNoteId, setHoveredNoteId]   = useState(null);
  const [menuNoteId, setMenuNoteId]         = useState(null);
  const [renamingNoteId, setRenamingNoteId] = useState(null);
  const [renameValue, setRenameValue]       = useState('');
  const [searchResults, setSearchResults]   = useState(null);
  const [showVersions, setShowVersions]     = useState(false);
  // Below `md` the sidebar is an off-canvas drawer; from `md` up this value is
  // inert, because the sidebar is permanent there and the transform that reads
  // it is overridden by `md:translate-x-0`.
  const [sidebarOpen, setSidebarOpen]       = useState(false);
  const fileInputRef = useRef(null);

  // Sync editor when selected note changes
  useEffect(() => {
    if (!selectedNote) { setEditorText(''); setNoteTitle(''); return; }
    setEditorText(selectedNote.contentText || '');
    setEditorDelta(selectedNote.content || null);
    setNoteTitle(selectedNote.title || '');
    setNoteTags(selectedNote.tags || []);
  }, [selectedNote?._id]);

  // Picking a note from the drawer has to dismiss it: on a phone the drawer
  // covers the editor it just navigated to, so leaving it open hides the result
  // of the tap. Above `md` setting this is a no-op on a permanent sidebar.
  const handleSelectNote = (note) => { selectNote(note); setSidebarOpen(false); };

  const handleNewNote = async () => {
    setSidebarOpen(false);
    try {
      await createNewNote();
      setEditorText('');
      setNoteTitle('Untitled Note');
    } catch (err) {
      alert('Failed to create note: ' + (err?.response?.data?.message || err.message));
    }
  };

  const handleSave = async () => {
    if (!selectedNote) return;
    setSaving(true);
    try {
      await saveNote(selectedNote._id, {
        title: noteTitle,
        tags: noteTags,
        content: editorDelta || { text: editorText },
        contentText: editorText
      });
    } catch (err) {
      alert('Save failed: ' + (err?.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedNote) return;
    if (!window.confirm('Delete "' + (selectedNote.title || 'Untitled') + '"?')) return;
    await removeNote(selectedNote._id);
  };

  const handleLogout = () => { logout(); navigate('/login'); };

  const handleRename = async () => {
    if (!renamingNoteId || !renameValue.trim()) { setRenamingNoteId(null); return; }
    try { await saveNote(renamingNoteId, { title: renameValue.trim() }); }
    catch (err) { console.error('Rename failed', err); }
    setRenamingNoteId(null);
    setRenameValue('');
  };

  const handleImport = () => fileInputRef.current?.click();

  const handleFileChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = ''; // reset so same file can be re-imported

    setImporting(true);
    try {
      let fileContent = '';
      const ext = file.name.split('.').pop().toLowerCase();

      if (ext === 'pdf') {
        fileContent = await extractTextFromPDF(file);
      } else if (ext === 'docx') {
        fileContent = await extractTextFromDOCX(file);
      } else {
        // .txt or .md — plain text
        fileContent = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (ev) => resolve(ev.target.result);
          reader.onerror = () => reject(new Error('Could not read file'));
          reader.readAsText(file);
        });
      }

      if (!fileContent) throw new Error('File appears to be empty or could not be parsed');

      const fileName = file.name.replace(/\.(txt|md|pdf|docx)$/i, '');

      // Use selected note or create a new one
      let targetId = selectedNote?._id;
      if (!targetId) {
        const note = await createNewNote();
        targetId = note._id;
      }

      await saveNote(targetId, {
        title: fileName,
        contentText: fileContent,
        content: { text: fileContent }
      });

      setEditorText(fileContent);
      setNoteTitle(fileName);
      alert(`✅ Imported "${fileName}" successfully (${ext.toUpperCase()})`);
    } catch (err) {
      alert('Import failed: ' + err.message);
    } finally {
      setImporting(false);
    }
  };

  const handleVersionRestore = (content) => {
    // content may be a Delta, a legacy { text } object, or a plain string
    if (content && typeof content === 'object' && Array.isArray(content.ops)) {
      setEditorDelta(content);
      setEditorText('');
    } else {
      const text = typeof content === 'string' ? content : (content?.text || '');
      setEditorText(text);
      setEditorDelta(null);
    }
    setShowVersions(false);
  };

  // Close note dropdown on outside click
  useEffect(() => {
    const fn = () => setMenuNoteId(null);
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, []);

  // Escape closes the drawer. Bound only while it is open so the handler is not
  // sitting on the document for the whole session, and so it cannot swallow
  // Escape from anything else on the page.
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setSidebarOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  /*
   * Force the drawer shut once the viewport is wide enough that it no longer
   * exists.
   *
   * MEASURED FAILURE, not a hypothetical. Open the drawer at 375 and widen to
   * 768 — rotating a tablet, or dragging a desktop window narrow and back —
   * and `sidebarOpen` stays true while the sidebar reverts to the permanent
   * column. The backdrop and the drawer's own ✕ are both `md:hidden` and so is
   * the ☰ toggle, so NOTHING on screen can set it back to false, and the scroll
   * lock below stays on: at 768x812 the dashboard is 1506px tall and could not
   * be scrolled at all.
   *
   * `matchMedia` rather than a resize listener: it fires only on the crossing
   * itself, and `sync()` runs once on mount so a session that STARTS wide is
   * consistent too.
   */
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const sync = () => { if (mq.matches) setSidebarOpen(false); };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  /*
   * Freeze the page behind an open drawer.
   *
   * This is not cosmetic. The drawer is `position: fixed`, and below `md` the
   * element that actually scrolls is the DOCUMENT, not <main> — <main> is
   * `flex-1` inside a container with no fixed height, so it grows to its
   * content and its own `overflow-y-auto` never engages. A touch-drag anywhere
   * on the backdrop therefore scrolls the notes away underneath a drawer that
   * stays nailed to the viewport, which reads as a broken overlay.
   *
   * The previous value is restored rather than cleared, so this cannot stomp an
   * `overflow` set elsewhere, and the cleanup runs on unmount too — navigating
   * away with the drawer open must not leave the body locked.
   */
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [sidebarOpen]);

  const displayNotes  = searchResults !== null ? searchResults : notes;
  const starredNotes  = useMemo(() => notes.filter((n) => starredIds.includes(n._id)), [notes, starredIds]);
  const avatar        = (user?.username || user?.name || user?.email || 'U')[0].toUpperCase();
  const displayName   = user?.username || user?.name || user?.email || 'User';

  return (
    <div className="flex min-h-screen bg-slate-100">

      {/* ── Sidebar ────────────────────────────────────────────────────────── */}
      {/*
        * Below `md` this is an off-canvas drawer; from `md` up it is EXACTLY the
        * column it has always been, which is what `md:static md:z-auto
        * md:translate-x-0 md:transition-none` is for — the four properties the
        * drawer adds are each cancelled at the breakpoint, so the desktop shell
        * is untouched.
        *
        * It had no breakpoint at all before. Measured in Chromium at 375x812:
        * the 280px column still took 280px, which left <main> 95px and the
        * note-graph card 47px — narrower than the text inside it.
        *
        * `fixed` rather than `absolute`: the document is what scrolls below
        * `md`, and an absolutely positioned drawer would scroll away with it.
        */}
      <aside
        id="dashboard-sidebar"
        aria-label="Notes"
        className={`fixed inset-y-0 left-0 z-40 flex w-[280px] flex-shrink-0 flex-col justify-between border-r border-slate-800/60 px-4 py-5 text-slate-100 transition-transform duration-200 ease-out md:static md:z-auto md:translate-x-0 md:transition-none ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
        style={{ background: '#1a1a2e' }}>

        <div className="flex min-h-0 flex-1 flex-col">
          {/* Brand */}
          <div className="mb-4 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight">Digital Second Brain</h1>
              <p className="mt-0.5 truncate text-xs text-slate-400">{displayName}</p>
            </div>
            <button type="button" onClick={() => setSidebarOpen(false)}
              aria-label="Close notes sidebar"
              className="-mr-1 flex-shrink-0 rounded-md px-2 py-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100 md:hidden">
              <span aria-hidden="true">✕</span>
            </button>
          </div>

          {/* Search */}
          <div className="mb-3">
            <SearchBar onResults={setSearchResults} placeholder="Search notes…" />
          <SearchResults
            results={searchResults}
            onSelect={(note) => { handleSelectNote(note); setSearchResults(null); }}
            onClear={() => setSearchResults(null)}
          />
          </div>

          {/* New Note */}
          <button type="button" onClick={handleNewNote}
            className="mb-4 rounded-lg bg-indigo-500 px-3 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 active:scale-95">
            + New Note
          </button>

          {/* Notes list */}
          <div className="flex-1 overflow-y-auto">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              {searchResults !== null ? `Results (${searchResults.length})` : 'All Notes'}
            </p>

            {loading && <p className="text-xs text-slate-400">Loading…</p>}

            <div className="space-y-0.5">
              {displayNotes.map((note) => {
                const selected = selectedNote?._id === note._id;
                const starred  = starredIds.includes(note._id);
                return (
                  <div key={note._id}
                    className={`group relative flex items-center justify-between rounded-md px-2 py-1.5 transition ${selected ? 'bg-indigo-600/40' : 'hover:bg-white/10'}`}
                    onMouseEnter={() => setHoveredNoteId(note._id)}
                    onMouseLeave={() => setHoveredNoteId(null)}>

                    {renamingNoteId === note._id ? (
                      <input value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={handleRename}
                        onKeyDown={(e) => e.key === 'Enter' && handleRename()}
                        className="flex-1 bg-transparent text-sm text-slate-100 outline-none" autoFocus />
                    ) : (
                      <button type="button" onClick={() => handleSelectNote(note)}
                        className="min-w-0 flex-1 truncate text-left text-sm text-slate-100">
                        {note.title || 'Untitled'}
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => toggleStar(note._id)}
                        className={`text-sm transition ${starred ? 'text-yellow-300' : 'text-slate-500 opacity-0 group-hover:opacity-100'}`}>
                        {starred ? '★' : '☆'}
                      </button>
                      {hoveredNoteId === note._id && (
                        <button type="button"
                          onClick={(e) => { e.stopPropagation(); setMenuNoteId(menuNoteId === note._id ? null : note._id); }}
                          className="text-xs text-slate-400 hover:text-slate-200 px-1">
                          ···
                        </button>
                      )}
                    </div>

                    {menuNoteId === note._id && (
                      <div className="absolute right-0 top-full z-20 mt-1 w-32 rounded-md bg-white shadow-lg"
                        onMouseDown={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => { setRenamingNoteId(note._id); setRenameValue(note.title || ''); setMenuNoteId(null); }}
                          className="block w-full px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-100">
                          Rename
                        </button>
                        <button
                          onClick={() => { if (window.confirm('Delete this note?')) removeNote(note._id); setMenuNoteId(null); }}
                          className="block w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50">
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Starred section */}
            <p className="mb-2 mt-5 text-[10px] font-semibold uppercase tracking-widest text-slate-400">Starred</p>
            {starredNotes.length === 0
              ? <p className="text-xs text-slate-500">No starred notes yet.</p>
              : (
                <div className="space-y-0.5">
                  {starredNotes.map((note) => (
                    <button key={note._id} type="button" onClick={() => handleSelectNote(note)}
                      className="block w-full truncate rounded-md px-2 py-1.5 text-left text-sm text-yellow-200 transition hover:bg-white/10">
                      ★ {note.title || 'Untitled'}
                    </button>
                  ))}
                </div>
              )
            }
          </div>
        </div>

        {/* Bottom: graph link + user + logout */}
        <div className="mt-4 flex-shrink-0">
          <Link to="/graph" onClick={() => setSidebarOpen(false)}
            className="block rounded-md border border-slate-600 px-3 py-2 text-center text-sm text-slate-200 transition hover:bg-white/10">
            Graph View
          </Link>
          <hr className="my-4 border-slate-700" />
          <div className="mb-3 flex items-center gap-2">
            <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-indigo-500 text-xs font-bold text-white">
              {avatar}
            </div>
            <span className="truncate text-sm text-slate-300">{displayName}</span>
          </div>
          <button type="button" onClick={handleLogout}
            className="text-sm text-red-400 transition hover:text-red-300">
            Logout
          </button>
        </div>
      </aside>

      {/*
        * Backdrop. Only below `md`, only while the drawer is open — at `md` and
        * up there is nothing to dismiss. It sits under the drawer (z-30 against
        * z-40) and over the sticky bar below, so an open drawer cannot be
        * reached around.
        */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/60 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Main content ───────────────────────────────────────────────────── */}
      {/*
        * `min-w-0` is load-bearing, not decoration: a flex item defaults to
        * `min-width: auto`, so without it <main> refuses to shrink below its
        * content's intrinsic width and the editor toolbar pushes the whole row
        * wider than the viewport.
        *
        * The `p-6` that used to live here moved to the inner wrapper so the
        * mobile bar can sit flush against the top edge. From `md` up the
        * padding is the same 24px it always was.
        */}
      <main className="min-w-0 flex-1 overflow-y-auto">

        {/*
          * The drawer's only way back once it is closed. `md:hidden` because
          * from `md` up the sidebar never leaves, so a toggle for it would be a
          * button that does nothing.
          */}
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-slate-100/95 px-4 py-2.5 backdrop-blur md:hidden">
          <button type="button" onClick={() => setSidebarOpen(true)}
            aria-label="Open notes sidebar"
            aria-expanded={sidebarOpen}
            aria-controls="dashboard-sidebar"
            className="flex-shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 transition hover:bg-slate-50 active:scale-95">
            <span aria-hidden="true">☰</span>
          </button>
          <span className="min-w-0 truncate text-sm font-semibold text-slate-700">
            {selectedNote ? (noteTitle || 'Untitled') : 'Digital Second Brain'}
          </span>
        </div>

        <div className="p-4 md:p-6">
          {!selectedNote ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
              <h2 className="text-2xl font-semibold text-slate-800">Welcome back, {displayName}</h2>
              <p className="mt-2 text-slate-500">Select a note from the sidebar or create a new one to start writing.</p>
              <p className="mt-4 text-sm text-slate-400">
                Total notes: <span className="font-semibold text-slate-700">{notes.length}</span>
              </p>
            </div>
          ) : (
            <div className="space-y-5">

              {/* ── Editor card ── */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                {/* Toolbar */}
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <ExportMenu noteId={selectedNote._id} />

                  {/* Import button */}
                  <button type="button" onClick={handleImport} disabled={importing}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                    title="Import .txt, .md, .pdf, or .docx">
                    {importing ? (
                      <>
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
                        Importing…
                      </>
                    ) : (
                      <>📥 Import</>
                    )}
                  </button>
                  <span className="text-[11px] text-slate-400"></span>

                  {/* Version history toggle */}
                  <button type="button" onClick={() => setShowVersions((v) => !v)}
                    className={`flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-medium transition ${showVersions ? 'border-indigo-400 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                    🕐 History
                  </button>

                  {/* Delete */}
                  <button type="button" onClick={handleDelete}
                    className="flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-500 transition hover:bg-red-50">
                    🗑️ Delete
                  </button>

                  {/* Save */}
                  <div className="ml-auto">
                    <button type="button" onClick={handleSave} disabled={saving}
                      className="rounded-md bg-slate-800 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-slate-700 disabled:opacity-60">
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>

                {/* Title */}
                <input value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  onBlur={handleSave}
                  placeholder="Note title…"
                  className="mb-3 w-full border-b border-transparent pb-1 text-xl font-semibold text-slate-800 outline-none transition placeholder:text-slate-300 focus:border-slate-200" />


                <TagInput tags={noteTags} onChange={setNoteTags} />

                <NoteEditor
                  initialValue={selectedNote?.content ?? null}
                  onChange={({ delta, text }) => {
                    setEditorText(text || '');
                    setEditorDelta(delta || null);
                  }}
                />
              </section>

              {/* Version history panel */}
              {showVersions && selectedNote?._id && (
                <VersionHistory noteId={selectedNote._id} onRestore={handleVersionRestore} />
              )}

              {/* AI / Graph / Linked notes */}
              {/* AI / Graph / Linked notes — paste this section into Dashboard.jsx
                  replacing the existing:
                    <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                      <AIPanel ... />
                      <NoteGraph ... />
                      <LinkedNotesPanel ... />
                    </section>
              */}
              {selectedNote?._id && (
                <section className="space-y-4">
                  {/* Note Graph — full width so the tree is readable */}
                  <Suspense fallback={
                    <div className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">
                      Loading graph…
                    </div>
                  }>
                    <NoteGraph noteId={selectedNote._id} />
                  </Suspense>

                  {/* AI panel + Related notes — side by side below the graph */}
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <AIPanel noteId={selectedNote._id} />
                    <LinkedNotesPanel noteId={selectedNote._id} onNoteSelect={selectNote} />
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Hidden file input — accepts txt, md, pdf, docx */}
      <input ref={fileInputRef} type="file" accept=".txt,.md,.pdf,.docx"
        onChange={handleFileChange} className="hidden" />
    </div>
  );
}