import { useEffect, useId, useRef, useState, type DragEvent } from 'react'
import {
  deleteWorkspaceTable,
  QueryApiError,
  uploadWorkspaceFiles,
} from '@/services/queryApi'
import type {
  DeleteWorkspaceTableResponse,
  Language,
  UploadWorkspaceResponse,
  UsageQuotaStatus,
} from '@/types/query'

interface WorkspaceUploadPanelProps {
  open: boolean
  language: Language
  usage: UsageQuotaStatus | null
  onUploaded: (response: UploadWorkspaceResponse) => void
  onDeleted: (response: DeleteWorkspaceTableResponse) => void
  onOpenUpgrade: () => void
  onQuickPrompt: (prompt: string) => void
  onClose: () => void
}

const uploadCopy = {
  hi: {
    title: 'CSV / Excel वर्कस्पेस डेटा अपलोड करें',
    subtitle: 'आपकी फ़ाइलें अलग SQLite वर्कस्पेस में रीड-ओनली क्वेरी के लिए सुरक्षित रहती हैं।',
    close: 'बंद करें',
    dropLabel: 'CSV या Excel (.xlsx / .xlsm) फ़ाइलें चुनें या यहाँ ड्रॉप करें',
    chooseFiles: 'फ़ाइलें चुनें',
    dropHint: 'एक साथ कई CSV/Excel फ़ाइलें चुनी जा सकती हैं (अधिकतम 20 MB; PDF/छवि OCR समर्थित नहीं)',
    modeLabel: 'अपलोड मोड',
    replaceMode: 'टेबल बदलें (Replace)',
    appendMode: 'पंक्तियाँ जोड़ें (Append)',
    selectedFiles: 'चयनित फ़ाइलें',
    remove: 'हटाएँ',
    uploadBtn: 'अपलोड और इंडेक्स करें',
    uploading: 'फ़ाइलें प्रोसेस हो रही हैं...',
    quotaUnlimited: 'Business Pro · असीमित फ़ाइल अपलोड',
    quotaRemaining: (rem: number, lim: number) =>
      `Free Starter: आज ${lim} में से ${rem} फ़ाइल अपलोड शेष`,
    upgradeCta: 'असीमित के लिए Upgrade करें',
    activeTables: 'सक्रिय वर्कस्पेस टेबल',
    noTables: 'अभी कोई CSV या Excel फ़ाइल अपलोड नहीं हुई है। विश्लेषण शुरू करने के लिए फ़ाइल अपलोड करें।',
    domains: ['फ़ार्मेसी', 'रिटेल / थोक', 'कॉलेज / फीस', 'वित्त / इन्वेंटरी', 'शोरूम'],
    rows: 'पंक्तियाँ',
    askTable: 'इस टेबल से पूछें',
    deleteTable: 'हटाएँ',
    deleteTableAria: (name: string) => `${name} टेबल हटाएँ`,
    confirmDeletePrompt: (name: string) =>
      `"${name}" टेबल हटाएँ? हटाने से आज का फ़ाइल अपलोड कोटा वापस नहीं मिलेगा।`,
    confirmDeleteBtn: 'हटाना पक्का करें',
    deletingBtn: 'हटाया जा रहा है...',
    cancelBtn: 'रद्द करें',
    deleteSuccess: (name: string) => `टेबल "${name}" वर्कस्पेस से हटाई गई।`,
    uploadSuccess: (count: number) => `${count} टेबल सफलतापूर्वक वर्कस्पेस में जोड़ी गईं।`,
  },
  en: {
    title: 'Upload CSV / Excel Workspace Data',
    subtitle: 'Your spreadsheets load into an isolated read-only SQLite workspace for safe AI SQL.',
    close: 'Close',
    dropLabel: 'Choose or drop CSV / Excel (.xlsx, .xlsm) files',
    chooseFiles: 'Browse files',
    dropHint: 'Multi-file CSV / Excel supported (up to 20 MB/file; PDF & image OCR out of scope)',
    modeLabel: 'Write mode',
    replaceMode: 'Replace tables',
    appendMode: 'Append rows',
    selectedFiles: 'Selected files',
    remove: 'Remove',
    uploadBtn: 'Upload & Index Files',
    uploading: 'Indexing spreadsheets...',
    quotaUnlimited: 'Business Pro · Unlimited file uploads',
    quotaRemaining: (rem: number, lim: number) =>
      `Free Starter: ${rem} of ${lim} file uploads remaining today`,
    upgradeCta: 'Upgrade for Unlimited',
    activeTables: 'Active Workspace Tables',
    noTables: 'No CSV or Excel files uploaded yet. Upload your business spreadsheets to start querying.',
    domains: ['Pharmacy', 'Wholesale & Retail', 'College & Fees', 'Finance & Inventory', 'Showroom'],
    rows: 'rows',
    askTable: 'Ask about this table',
    deleteTable: 'Remove',
    deleteTableAria: (name: string) => `Remove table ${name}`,
    confirmDeletePrompt: (name: string) =>
      `Remove "${name}"? Removing a table won't refund today's upload quota.`,
    confirmDeleteBtn: 'Confirm Remove',
    deletingBtn: 'Removing...',
    cancelBtn: 'Cancel',
    deleteSuccess: (name: string) => `Removed table "${name}" from your workspace.`,
    uploadSuccess: (count: number) => `Uploaded and indexed ${count} workspace table(s).`,
  },
} as const

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

export default function WorkspaceUploadPanel({
  open,
  language,
  usage,
  onUploaded,
  onDeleted,
  onOpenUpgrade,
  onQuickPrompt,
  onClose,
}: WorkspaceUploadPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const fileInputId = useId()

  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [mode, setMode] = useState<'replace' | 'append'>('replace')
  const [dragActive, setDragActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmDeleteTable, setConfirmDeleteTable] = useState<string | null>(null)
  const [deletingTable, setDeletingTable] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [quotaBlocked, setQuotaBlocked] = useState(false)
  const [successMsg, setSuccessMsg] = useState('')

  const t = uploadCopy[language]

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setErrorMsg('')
      setQuotaBlocked(false)
      setConfirmDeleteTable(null)
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  function addFiles(incoming: FileList | null) {
    if (!incoming || incoming.length === 0) return
    const nextList = Array.from(incoming)
    setErrorMsg('')
    setQuotaBlocked(false)
    setSuccessMsg('')
    setSelectedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`))
      const merged = [...prev]
      for (const file of nextList) {
        const key = `${file.name}:${file.size}`
        if (!seen.has(key)) {
          seen.add(key)
          merged.push(file)
        }
      }
      return merged
    })
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragActive(false)
    addFiles(event.dataTransfer?.files ?? null)
  }

  async function handleUpload() {
    if (selectedFiles.length === 0 || busy) return
    setBusy(true)
    setErrorMsg('')
    setQuotaBlocked(false)
    setSuccessMsg('')
    try {
      const result = await uploadWorkspaceFiles(selectedFiles, mode)
      setSelectedFiles([])
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      setSuccessMsg(t.uploadSuccess(result.ingested.length))
      onUploaded(result)
    } catch (err) {
      if (err instanceof QueryApiError) {
        setErrorMsg(err.message)
        setQuotaBlocked(err.isQuotaError)
      } else {
        setErrorMsg(
          err instanceof Error && err.message
            ? err.message
            : 'Upload failed. Check that the FastAPI backend is running.',
        )
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmDelete(tableName: string) {
    if (deletingTable) return
    setDeletingTable(tableName)
    setErrorMsg('')
    setQuotaBlocked(false)
    setSuccessMsg('')
    try {
      const result = await deleteWorkspaceTable(tableName)
      setConfirmDeleteTable(null)
      setSuccessMsg(t.deleteSuccess(result.deleted_table))
      onDeleted(result)
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to remove workspace table.',
      )
    } finally {
      setDeletingTable(null)
    }
  }

  const tables = usage?.tables ?? []
  const fileLimit = usage?.files_limit ?? 2
  const filesRemaining =
    usage === null
      ? 2
      : usage.unlimited_files
        ? null
        : (usage.files_remaining ?? Math.max(0, fileLimit - usage.files_used))

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
      className="qura-modal-dialog qura-thin-scroll fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[560px] overflow-y-auto rounded-3xl border border-slate-200/80 bg-white/95 p-0 text-[#182236] shadow-[0_24px_60px_rgba(15,23,42,0.22)] backdrop-blur-xl backdrop:bg-slate-950/55 dark:border-white/[0.09] dark:bg-[#131822]/95 dark:text-slate-100 dark:shadow-[0_24px_64px_rgba(0,0,0,0.65)] dark:backdrop:bg-black/70"
    >
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-cyan-400/80 via-blue-500/80 to-indigo-400/70"
      />

      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold tracking-tight">
              {t.title}
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {t.subtitle}
            </p>
          </div>
          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4.5"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/85 px-3.5 py-2 text-xs dark:border-white/[0.08] dark:bg-[#0b111d]">
          <span
            className={`font-semibold ${
              filesRemaining === 0
                ? 'text-rose-600 dark:text-rose-300'
                : 'text-[#285cb5] dark:text-cyan-300'
            }`}
          >
            {usage?.unlimited_files || filesRemaining === null
              ? t.quotaUnlimited
              : t.quotaRemaining(filesRemaining, fileLimit)}
          </span>
          {(!usage || usage.plan === 'free') && (
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenUpgrade()
              }}
              className="cursor-pointer rounded-full bg-cyan-500/15 px-2.5 py-1 text-[11px] font-bold text-[#245bb7] transition-colors hover:bg-cyan-500/25 dark:text-cyan-200"
            >
              {t.upgradeCta}
            </button>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragActive(true)
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`mt-4 rounded-2xl border-2 border-dashed p-5 text-center transition-colors duration-150 ${
            dragActive
              ? 'border-cyan-400 bg-cyan-500/10'
              : 'border-slate-300/85 bg-slate-50/70 hover:border-blue-400/70 dark:border-white/15 dark:bg-[#0b111d]/80 dark:hover:border-cyan-400/45'
          }`}
        >
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            multiple
            accept=".csv,.xlsx,.xlsm,.xls"
            onChange={(e) => addFiles(e.target.files)}
            className="sr-only"
          />
          <p className="text-sm font-semibold">{t.dropLabel}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.dropHint}</p>
          <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
            {t.domains.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200/80 dark:bg-[#131822] dark:text-slate-300 dark:ring-white/[0.08]"
              >
                {tag}
              </span>
            ))}
          </div>
          <label
            htmlFor={fileInputId}
            className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-4 py-1.5 text-xs font-semibold text-[#245bb7] shadow-xs transition-[transform,background-color] duration-150 hover:bg-slate-50 active:scale-95 dark:border-white/[0.09] dark:bg-[#182030] dark:text-cyan-200 dark:hover:bg-[#1e273a]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            <span>{t.chooseFiles}</span>
          </label>
        </div>

        {selectedFiles.length > 0 && (
          <div className="mt-4 grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t.selectedFiles} ({selectedFiles.length})
              </span>
              <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 text-xs dark:border-white/[0.08] dark:bg-[#0b0f17]">
                <button
                  type="button"
                  aria-pressed={mode === 'replace'}
                  onClick={() => setMode('replace')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    mode === 'replace'
                      ? 'bg-white text-[#245bb7] shadow-xs dark:bg-[#1e2636] dark:text-cyan-200'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {t.replaceMode}
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'append'}
                  onClick={() => setMode('append')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                    mode === 'append'
                      ? 'bg-white text-[#245bb7] shadow-xs dark:bg-[#1e2636] dark:text-cyan-200'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {t.appendMode}
                </button>
              </div>
            </div>

            <ul className="grid max-h-36 gap-1.5 overflow-y-auto qura-thin-scroll">
              {selectedFiles.map((file, idx) => (
                <li
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 text-xs dark:border-white/[0.07] dark:bg-[#0b111d]"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-semibold">{file.name}</span>
                    <span className="ml-2 text-slate-400 tabular-nums">
                      {formatFileSize(file.size)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFiles((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                    }
                    className="shrink-0 cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                  >
                    {t.remove}
                  </button>
                </li>
              ))}
            </ul>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUpload()}
              className="mt-1 inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl bg-gradient-to-r from-[#2864ce] to-cyan-500 px-4 text-sm font-semibold text-white shadow-xs transition-[transform,opacity] duration-150 hover:opacity-95 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? t.uploading : t.uploadBtn}
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f5c2bc] bg-[#fcece9] px-3 py-2 text-xs font-medium text-[#b33c30] dark:border-red-500/35 dark:bg-red-950/50 dark:text-red-200"
          >
            <span>{errorMsg}</span>
            {quotaBlocked && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenUpgrade()
                }}
                className="cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
              >
                {t.upgradeCta}
              </button>
            )}
          </div>
        )}

        {successMsg && (
          <p
            role="status"
            aria-live="polite"
            className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-200"
          >
            {successMsg}
          </p>
        )}

        <div className="mt-5 border-t border-slate-200/75 pt-4 dark:border-white/[0.07]">
          <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
            {t.activeTables} ({tables.length})
          </h3>
          {tables.length === 0 ? (
            <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {t.noTables}
            </p>
          ) : (
            <ul className="mt-2.5 grid max-h-48 gap-2 overflow-y-auto qura-thin-scroll">
              {tables.map((tbl) => (
                <li
                  key={tbl.table_name}
                  className="rounded-2xl border border-slate-200/80 bg-slate-50/85 p-3 dark:border-white/[0.08] dark:bg-[#0b111d]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#245bb7] dark:text-cyan-300">
                        {tbl.table_name}
                      </span>
                      <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600 dark:bg-white/[0.07] dark:text-slate-300">
                        {tbl.row_count} {t.rows}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deletingTable === tbl.table_name}
                        onClick={() => {
                          onClose()
                          onQuickPrompt(
                            language === 'hi'
                              ? `${tbl.table_name} के शीर्ष 5 रिकॉर्ड और मुख्य सारांश दिखाएँ`
                              : `Summarize top 5 records and key totals from ${tbl.table_name}`,
                          )
                        }}
                        className="cursor-pointer rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#182236] hover:border-blue-400/70 hover:text-[#245bb7] disabled:opacity-50 dark:border-white/[0.09] dark:bg-[#131822] dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:text-cyan-200"
                      >
                        {t.askTable}
                      </button>
                      <button
                        type="button"
                        disabled={deletingTable === tbl.table_name}
                        aria-label={t.deleteTableAria(tbl.table_name)}
                        aria-expanded={confirmDeleteTable === tbl.table_name}
                        onClick={() => {
                          setErrorMsg('')
                          setSuccessMsg('')
                          setConfirmDeleteTable((current) =>
                            current === tbl.table_name ? null : tbl.table_name,
                          )
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200/90 bg-rose-50/70 px-2 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200 dark:hover:bg-rose-900/50"
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="size-3"
                        >
                          <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0-1 14a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 6" />
                        </svg>
                        <span>{t.deleteTable}</span>
                      </button>
                    </div>
                  </div>
                  {confirmDeleteTable === tbl.table_name && (
                    <div
                      role="region"
                      aria-label={t.confirmDeletePrompt(tbl.table_name)}
                      className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/80 bg-rose-50/90 px-3 py-2 text-[11px] text-rose-900 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-100"
                    >
                      <span className="leading-4 font-medium">
                        {t.confirmDeletePrompt(tbl.table_name)}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingTable === tbl.table_name}
                          onClick={() => setConfirmDeleteTable(null)}
                          className="cursor-pointer rounded-lg border border-slate-300/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/15 dark:bg-[#131822] dark:text-slate-200 dark:hover:bg-white/[0.08]"
                        >
                          {t.cancelBtn}
                        </button>
                        <button
                          type="button"
                          disabled={deletingTable === tbl.table_name}
                          onClick={() => void handleConfirmDelete(tbl.table_name)}
                          className="cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500 disabled:cursor-wait disabled:opacity-60"
                        >
                          {deletingTable === tbl.table_name
                            ? t.deletingBtn
                            : t.confirmDeleteBtn}
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {tbl.columns.slice(0, 8).map((col) => (
                      <span
                        key={col}
                        className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 ring-1 ring-inset ring-slate-200/80 dark:bg-[#131822] dark:text-slate-300 dark:ring-white/[0.08]"
                      >
                        {col}
                      </span>
                    ))}
                    {tbl.columns.length > 8 && (
                      <span className="px-1 text-[10px] text-slate-400">
                        +{tbl.columns.length - 8}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  )
}
