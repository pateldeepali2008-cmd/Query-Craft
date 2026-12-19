import { useEffect, useId, useRef } from 'react'
import type { ChatThread, Language } from '@/types/query'

interface HistoryDrawerProps {
  open: boolean
  threads: ChatThread[]
  activeChatId: string | null
  cloudSyncActive: boolean
  language: Language
  onSelect: (chatId: string) => void
  onNewChat: () => void
  onDelete: (chatId: string) => void
  onClose: () => void
}

const historyCopy = {
  hi: {
    title: 'चैट इतिहास',
    newChat: 'नई चैट',
    close: 'बंद करें',
    cloudSynced: 'Firestore क्लाउड सिंक सक्रिय',
    localOnly: 'लोकल स्टोरेज (डेमो / ऑफ़लाइन)',
    empty: 'अभी कोई सहेजी गई चैट नहीं है। प्रश्न पूछकर शुरुआत करें।',
    deleteChat: 'चैट हटाएँ',
    messages: 'संदेश',
  },
  en: {
    title: 'Chat History',
    newChat: 'New chat',
    close: 'Close',
    cloudSynced: 'Firestore cloud sync active',
    localOnly: 'Local history (browser storage)',
    empty: 'No saved chats yet. Ask a question to start a thread.',
    deleteChat: 'Delete chat',
    messages: 'msgs',
  },
} as const

function formatRelativeTime(timestamp: number, language: Language): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSec < 60) return language === 'hi' ? 'अभी' : 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp))
}

export default function HistoryDrawer({
  open,
  threads,
  activeChatId,
  cloudSyncActive,
  language,
  onSelect,
  onNewChat,
  onDelete,
  onClose,
}: HistoryDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const t = historyCopy[language]

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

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
      className="qura-modal-dialog fixed inset-y-4 right-4 left-auto m-0 h-[calc(100dvh-2rem)] max-h-none w-[calc(100%-2rem)] max-w-[340px] rounded-3xl border border-slate-200/80 bg-white/95 p-0 text-[#182236] shadow-[0_24px_60px_rgba(15,23,42,0.22)] backdrop-blur-xl backdrop:bg-slate-950/55 dark:border-white/[0.09] dark:bg-[#131822]/95 dark:text-slate-100 dark:shadow-[0_24px_64px_rgba(0,0,0,0.65)] dark:backdrop:bg-black/70"
    >
      <div className="flex h-full flex-col">
        <div
          aria-hidden="true"
          className="h-[2px] w-full shrink-0 bg-gradient-to-r from-cyan-400/80 via-blue-500/80 to-indigo-400/70"
        />

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/75 px-4 py-3.5 dark:border-white/[0.07]">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-bold tracking-tight">
              {t.title}
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span
                className={`size-1.5 rounded-full ${
                  cloudSyncActive ? 'bg-emerald-400' : 'bg-cyan-400'
                }`}
              />
              <span>{cloudSyncActive ? t.cloudSynced : t.localOnly}</span>
            </p>
          </div>

          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-slate-500 transition-[transform,color,background-color] duration-150 hover:bg-slate-100 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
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

        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              onNewChat()
              onClose()
            }}
            className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2864ce] to-cyan-500 px-3 text-sm font-semibold text-white shadow-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:opacity-95 active:scale-[0.98]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>{t.newChat}</span>
          </button>
        </div>

        <div className="qura-thin-scroll flex-1 overflow-y-auto px-3 pb-4">
          {threads.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200/80 bg-slate-50/70 px-3.5 py-6 text-center text-xs leading-5 text-slate-500 dark:border-white/[0.08] dark:bg-[#0b0f17]/70 dark:text-slate-400">
              {t.empty}
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {threads.map((thread) => {
                const isActive = thread.id === activeChatId
                return (
                  <li key={thread.id} className="group relative flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(thread.id)
                        onClose()
                      }}
                      className={`flex min-w-0 flex-1 cursor-pointer flex-col items-start rounded-2xl border px-3 py-2.5 pr-9 text-left transition-[transform,color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.99] ${
                        isActive
                          ? 'border-blue-300/80 bg-[#edf4ff] text-[#182236] dark:border-cyan-400/35 dark:bg-[#172235] dark:text-slate-100'
                          : 'border-transparent bg-transparent text-slate-700 hover:border-slate-200/80 hover:bg-slate-50 dark:text-slate-300 dark:hover:border-white/[0.07] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="w-full truncate text-sm font-semibold">
                        {thread.title}
                      </span>
                      <span className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{formatRelativeTime(thread.updatedAt, language)}</span>
                        <span>·</span>
                        <span>
                          {thread.messages.length} {t.messages}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-label={`${t.deleteChat}: ${thread.title}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onDelete(thread.id)
                      }}
                      className="absolute right-2 grid size-7 cursor-pointer place-items-center rounded-full text-slate-400 opacity-75 transition-[opacity,color,background-color] duration-150 hover:bg-red-500/10 hover:text-red-500 hover:opacity-100 group-hover:opacity-100 dark:text-slate-500 dark:hover:text-red-300"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="size-3.5"
                      >
                        <path d="m6 6 12 12M18 6 6 18" />
                      </svg>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  )
}
