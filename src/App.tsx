import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import AuthModal from '@/components/AuthModal'
import ChartRenderer from '@/components/ChartRenderer'
import FeedbackPanel, { feedbackMessages } from '@/components/FeedbackPanel'
import HistoryDrawer from '@/components/HistoryDrawer'
import UpgradeModal from '@/components/UpgradeModal'
import WorkspaceUploadPanel from '@/components/WorkspaceUploadPanel'
import {
  createThreadId,
  createThreadTitle,
  deleteCloudThread,
  fetchCloudThreads,
  isCloudSyncUser,
  loadActiveChatId,
  loadLastAuthScope,
  loadLocalThreads,
  mergeThreads,
  resolveStorageScope,
  saveActiveChatId,
  saveLastAuthScope,
  saveLocalThreads,
  sortThreads,
  syncCloudThread,
} from '@/lib/chatHistory'
import { subscribeAuthState, type AuthUser } from '@/lib/firebaseAuth'
import {
  buildChatReply,
  classifyPromptIntent,
  resolveReplyLanguage,
  type ReplyLanguage,
} from '@/lib/intentRouter'
import {
  executeChat,
  executeQuery,
  fetchUsageStatus,
  QueryApiError,
  resolveChatEndpoint,
  submitFeedbackNonBlocking,
} from '@/services/queryApi'
import type {
  ChatThread,
  DatasetTarget,
  DeleteWorkspaceTableResponse,
  Language,
  MessageFeedback,
  PersistedChatMessage,
  Theme,
  UploadWorkspaceResponse,
  UsageQuotaStatus,
} from '@/types/query'

const paths = {
  mic: (
    <>
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3 0h6" />
    </>
  ),
  send: <path d="M12 19V5m-6 6 6-6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  sales: <path d="M4 5v15h16m-11-4v-4m5 4V8m5 8v-6" />,
  trend: <path d="m3 17 6-6 4 4 7-8m-5 0h5v5" />,
  pie: (
    <>
      <path d="M21 12A9 9 0 1 1 12 3v9Z" />
      <path d="M21 9A6 6 0 0 0 15 3v6Z" />
    </>
  ),
  table: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 9.5h17M9.5 9.5v10" />
    </>
  ),
  settings: (
    <>
      <path d="m10 3-.7 2.4-1.5.9-2.4-.6-2 3.4 1.7 1.8v2.2l-1.7 1.8 2 3.4 2.4-.6 1.5.9L10 21h4l.7-2.4 1.5-.9 2.4.6 2-3.4-1.7-1.8v-2.2l1.7-1.8-2-3.4-2.4.6-1.5-.9L14 3Z" />
      <circle cx="12" cy="12" r="2.7" />
    </>
  ),
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19" />
    </>
  ),
  dark: <path d="M20.5 15A8.8 8.8 0 0 1 9 3.5 8.8 8.8 0 1 0 20.5 15Z" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />,
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  retry: (
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </>
  ),
  edit: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  thumbUp: (
    <>
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </>
  ),
  thumbDown: (
    <>
      <path d="M17 14V2" />
      <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
    </>
  ),
  upload: (
    <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
  ),
  sparkle: (
    <path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8Z" />
  ),
}

function Icon({
  name,
  className = 'size-5',
}: {
  name: keyof typeof paths
  className?: string
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {paths[name]}
    </svg>
  )
}

function AmbientBackdrop({ subtle = false }: { subtle?: boolean }) {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
      <div
        className={`qura-aurora absolute -inset-[12%] transition-opacity duration-500 ${
          subtle ? 'opacity-45' : 'opacity-100'
        } bg-[radial-gradient(ellipse_55%_42%_at_50%_18%,rgba(34,211,238,0.10),transparent_68%),radial-gradient(ellipse_48%_40%_at_72%_66%,rgba(59,130,246,0.07),transparent_66%)] dark:bg-[radial-gradient(ellipse_55%_42%_at_50%_18%,rgba(34,211,238,0.11),transparent_68%),radial-gradient(ellipse_48%_40%_at_72%_66%,rgba(59,130,246,0.08),transparent_66%)]`}
      />
    </div>
  )
}

const languages = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिन्दी' },
] as const

const themes = ['light', 'dark'] as const
const THEME_STORAGE_KEY = 'qura_theme_v1'
const LANG_STORAGE_KEY = 'qura_lang_v1'
const SHOWROOM_DEMO_STORAGE_KEY = 'qura_legacy_showroom_optin_v1'

function getInitialShowroomOptIn(): boolean {
  try {
    return window.localStorage.getItem(SHOWROOM_DEMO_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function getInitialLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY)
    if (stored === 'hi' || stored === 'en') {
      return stored
    }
  } catch {
    // Ignore storage restrictions.
  }
  return 'en'
}

function getInitialTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') {
      return stored
    }
  } catch {
    // Ignore storage restrictions.
  }
  return 'dark'
}

const copy = {
  hi: {
    heading: 'अपने बिज़नेस डेटा से पूछें।',
    subtitle: 'CSV या Excel अपलोड करें — रीड-ओनली SQL, चार्ट और जवाब पाएं।',
    placeholder: 'बिक्री, स्टॉक, फीस, रेवेन्यू या ट्रेंड के बारे में पूछें...',
    listening: 'सुन रहा हूँ...',
    language: 'भाषा',
    signIn: 'साइन इन',
    profile: 'खाता और प्रोफ़ाइल',
    history: 'इतिहास',
    newChat: 'नई चैट',
    switchToLight: 'लाइट थीम चालू करें',
    switchToDark: 'डार्क थीम चालू करें',
    start: 'माइक्रोफ़ोन चालू करें',
    stop: 'माइक्रोफ़ोन बंद करें',
    search: 'विश्लेषण करें',
    loading: 'आपके डेटा का विश्लेषण हो रहा है...',
    footer: 'Powered by QURA AI · Query-Craft',
    close: 'बंद करें',
    copyMessage: 'कॉपी करें',
    copied: 'कॉपी हो गया!',
    retry: 'फिर से चलाएँ',
    editPrompt: 'प्रॉम्प्ट संपादित करें',
    like: 'पसंद',
    dislike: 'नापसंद',
    uploadData: 'CSV / Excel अपलोड करें',
    uploadShort: 'डेटा',
    upgrade: 'अपग्रेड',
    datasetWorkspace: 'मेरा वर्कस्पेस',
    datasetShowroom: 'लेगेसी शोरूम डेमो',
    legacyDemoLabel: 'लेगेसी शोरूम डेमो',
    legacyDemoHint: 'केवल ऑप्ट-इन करने पर ही नमूना ऑटो शोरूम डेटासेट दिखाएँ।',
    enableLegacyDemo: 'लेगेसी शोरूम डेमो आज़माएँ',
    uploadFirstTitle: 'शुरू करने के लिए अपनी CSV या Excel फ़ाइल अपलोड करें',
    uploadFirstDesc: 'फ़ार्मेसी, रिटेल, थोक, कॉलेज या वित्त स्प्रेडशीट — तुरंत सुरक्षित SQL और चार्ट पाएं।',
    uploadFirstError: 'पहले CSV या Excel फ़ाइल अपलोड करें (या लेगेसी शोरूम डेमो ऑप्ट-इन करें)।',
    quotaLeft: (rem: number, lim: number) => `${rem}/${lim} शेष`,
    quotaPro: (rem: number) => `Pro · ${rem.toLocaleString('en-IN')} शेष`,
    quotaStatusLabel: (rem: number, lim: number) => `शेष प्रश्न कोटा: ${rem}/${lim}`,
    planBillingTitle: 'प्लान और बिलिंग',
    planBillingDesc: (planLabel: string) => `वर्तमान प्लान: ${planLabel}`,
    planBillingAction: 'प्लान देखें',
    settings: 'सेटिंग्स',
    appearance: 'थीम',
    light: 'लाइट',
    dark: 'डार्क',
    unsupported: 'वॉइस इनपुट इस ब्राउज़र में उपलब्ध नहीं है। आप अपना सवाल टाइप कर सकते हैं।',
    permission: 'माइक्रोफ़ोन की अनुमति दें या अपना सवाल टाइप करें।',
    noSpeech: 'आवाज़ नहीं मिल सकी। फिर कोशिश करें या अपना सवाल टाइप करें।',
    failed: 'माइक्रोफ़ोन शुरू नहीं हो सका। आप अपना सवाल टाइप कर सकते हैं।',
  },
  en: {
    heading: 'Ask your business data.',
    subtitle: 'Upload CSV or Excel — get read-only SQL, charts, and answers.',
    placeholder: 'Ask about sales, inventory, fees, revenue, or trends...',
    listening: 'Listening...',
    language: 'Language',
    signIn: 'Sign In',
    profile: 'Account & Profile',
    history: 'History',
    newChat: 'New chat',
    switchToLight: 'Switch to light mode',
    switchToDark: 'Switch to dark mode',
    start: 'Start microphone',
    stop: 'Stop microphone',
    search: 'Run analysis',
    loading: 'Analyzing your data...',
    footer: 'Powered by QURA AI · Query-Craft',
    close: 'Close',
    copyMessage: 'Copy',
    copied: 'Copied!',
    retry: 'Regenerate',
    editPrompt: 'Edit prompt',
    like: 'Like',
    dislike: 'Dislike',
    uploadData: 'Upload CSV / Excel',
    uploadShort: 'Data',
    upgrade: 'Upgrade',
    datasetWorkspace: 'My Workspace',
    datasetShowroom: 'Legacy Showroom Demo',
    legacyDemoLabel: 'Legacy Showroom Demo',
    legacyDemoHint: 'Opt in manually to test with the built-in showroom dataset.',
    enableLegacyDemo: 'Opt in to Legacy Showroom Demo',
    uploadFirstTitle: 'Upload a CSV or Excel file to get started',
    uploadFirstDesc: 'Works with pharmacy, wholesale, retail, college, and finance spreadsheets.',
    uploadFirstError: 'Upload a CSV or Excel file first — no dataset is loaded in your workspace yet.',
    quotaLeft: (rem: number, lim: number) => `${rem}/${lim} left`,
    quotaPro: (rem: number) => `Pro · ${rem.toLocaleString('en-IN')} left`,
    quotaStatusLabel: (rem: number, lim: number) => `Prompt quota: ${rem} of ${lim} remaining`,
    planBillingTitle: 'Plan & Billing',
    planBillingDesc: (planLabel: string) => `Current plan: ${planLabel}`,
    planBillingAction: 'Manage plan',
    settings: 'Settings',
    appearance: 'Theme',
    light: 'Light',
    dark: 'Dark',
    unsupported: 'Voice input is not available in this browser. You can type your question instead.',
    permission: 'Allow microphone access or type your question.',
    noSpeech: 'No speech was picked up. Try again or type your question.',
    failed: 'The microphone could not start. You can type your question instead.',
  },
} as const

const genericBusinessPrompts = [
  {
    icon: 'sales',
    color: 'bg-[#eaf2ff] text-[#225cc4] dark:bg-blue-950/80 dark:text-blue-200',
    hi: 'रेवेन्यू के अनुसार टॉप 10 आइटम',
    en: 'Top 10 by revenue',
  },
  {
    icon: 'trend',
    color: 'bg-[#e7f5ec] text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200',
    hi: 'मासिक बिक्री ट्रेंड',
    en: 'Monthly sales trend',
  },
  {
    icon: 'pie',
    color: 'bg-[#fff5db] text-[#855602] dark:bg-amber-950/70 dark:text-amber-200',
    hi: 'कैटेगरी के अनुसार शेयर',
    en: 'Category breakdown',
  },
  {
    icon: 'table',
    color: 'bg-[#fcece9] text-[#b33c30] dark:bg-red-950/70 dark:text-red-200',
    hi: 'बकाया पेमेंट सारांश',
    en: 'Pending dues summary',
  },
] as const

const legacyShowroomPrompts = [
  {
    icon: 'sales',
    color: 'bg-[#eaf2ff] text-[#225cc4] dark:bg-blue-950/80 dark:text-blue-200',
    hi: 'टॉप 5 कारें',
    en: 'Top 5 cars',
  },
  {
    icon: 'trend',
    color: 'bg-[#e7f5ec] text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200',
    hi: 'मासिक ट्रेंड',
    en: 'Monthly trend',
  },
  {
    icon: 'pie',
    color: 'bg-[#fff5db] text-[#855602] dark:bg-amber-950/70 dark:text-amber-200',
    hi: 'पेमेंट शेयर',
    en: 'Payment share',
  },
  {
    icon: 'table',
    color: 'bg-[#fcece9] text-[#b33c30] dark:bg-red-950/70 dark:text-red-200',
    hi: 'इंदौर ग्राहक',
    en: 'Indore customers',
  },
] as const

type VoiceCapture = {
  lang: string
  interimResults: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

interface PendingQueryState {
  chatId: string
  question: string
}

interface DislikeDraftState {
  chatId: string
  msgId: string
  reasons: string[]
  comment: string
}

interface FeedbackNoticeState {
  chatId: string
  msgId: string
  message: string
}

function findPrecedingUserQuestion(
  messages: PersistedChatMessage[],
  assistantIndex: number,
): string {
  for (let i = assistantIndex - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      return messages[i].content
    }
  }
  return ''
}

function resolveMessageFeedbackLanguage(
  messages: PersistedChatMessage[],
  assistantIndex: number,
  assistantMsg: PersistedChatMessage,
  fallbackLanguage: Language,
): ReplyLanguage {
  const question = findPrecedingUserQuestion(messages, assistantIndex)
  if (question) {
    const promptLang = resolveReplyLanguage(question, fallbackLanguage)
    if (promptLang !== 'en') return promptLang
  }
  return resolveReplyLanguage(assistantMsg.content, fallbackLanguage)
}

function PreferenceGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold">{label}</legend>
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-white/[0.08] dark:bg-[#0b0f17]">
        {children}
      </div>
    </fieldset>
  )
}

function PreferenceButton({
  active,
  onClick,
  lang,
  font = '',
  children,
}: {
  active: boolean
  onClick: () => void
  lang?: Language
  font?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      lang={lang}
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold transition-colors duration-200 ${font} ${
        active
          ? 'bg-white text-[#245bb7] shadow-sm ring-1 ring-inset ring-blue-200 dark:bg-[#1e2636] dark:text-cyan-200 dark:ring-cyan-400/30'
          : 'text-[#536178] hover:bg-white/70 dark:text-slate-300 dark:hover:bg-white/[0.06]'
      }`}
    >
      {children}
    </button>
  )
}

export default function App() {
  const initialScopeRef = useRef<string>(loadLastAuthScope())
  const [storageScope, setStorageScope] = useState<string>(initialScopeRef.current)
  const [threads, setThreads] = useState<ChatThread[]>(() =>
    loadLocalThreads(initialScopeRef.current),
  )
  const [activeChatId, setActiveChatId] = useState<string | null>(() => {
    const scope = initialScopeRef.current
    const savedId = loadActiveChatId(scope)
    if (!savedId) return null
    const existing = loadLocalThreads(scope)
    return existing.some((item) => item.id === savedId) ? savedId : null
  })
  const [pendingQuery, setPendingQuery] = useState<PendingQueryState | null>(null)
  const [query, setQuery] = useState('')
  const [language, setLanguage] = useState<Language>(getInitialLanguage)
  const [listening, setListening] = useState(false)
  const [voiceNote, setVoiceNote] = useState('')
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [usageStatus, setUsageStatus] = useState<UsageQuotaStatus | null>(null)
  const [showroomDemoOptIn, setShowroomDemoOptIn] = useState<boolean>(getInitialShowroomOptIn)
  const [datasetTarget, setDatasetTarget] = useState<DatasetTarget>('workspace')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [dislikeDraft, setDislikeDraft] = useState<DislikeDraftState | null>(null)
  const [feedbackNotice, setFeedbackNotice] = useState<FeedbackNoticeState | null>(null)

  const capture = useRef<VoiceCapture | null>(null)
  const abortController = useRef<AbortController | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const threadEndRef = useRef<HTMLDivElement>(null)
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const threadsRef = useRef<ChatThread[]>(threads)
  const copyTimerRef = useRef<number | null>(null)
  const feedbackNoticeTimerRef = useRef<number | null>(null)
  const msgSeq = useRef(0)

  threadsRef.current = threads

  const text = copy[language]
  const activeThread = activeChatId
    ? threads.find((item) => item.id === activeChatId) ?? null
    : null
  const isGenerating = pendingQuery !== null && pendingQuery.chatId === activeChatId
  const hasConversation =
    (activeThread !== null && activeThread.messages.length > 0) || isGenerating
  const cloudSyncActive = isCloudSyncUser(authUser)

  useEffect(() => {
    let active = true
    void (async () => {
      const nextUsage = await fetchUsageStatus()
      if (active && nextUsage) {
        setUsageStatus(nextUsage)
      }
    })()

    const unsubscribe = subscribeAuthState((nextUser) => {
      if (!active) return
      setAuthUser(nextUser)

      const nextScope = resolveStorageScope(nextUser)
      saveLastAuthScope(nextScope)
      setStorageScope(nextScope)

      const localForScope = loadLocalThreads(nextScope)
      const savedActiveId = loadActiveChatId(nextScope)
      threadsRef.current = localForScope
      setThreads(localForScope)
      setActiveChatId(
        savedActiveId && localForScope.some((item) => item.id === savedActiveId)
          ? savedActiveId
          : null,
      )

      void (async () => {
        const nextUsage = await fetchUsageStatus()
        if (active && nextUsage) {
          setUsageStatus(nextUsage)
        }
      })()

      if (isCloudSyncUser(nextUser)) {
        const uid = nextUser.uid
        void (async () => {
          const cloudThreads = await fetchCloudThreads(uid)
          if (!active || !cloudThreads) return
          const merged = mergeThreads(loadLocalThreads(nextScope), cloudThreads)
          saveLocalThreads(nextScope, merged)
          threadsRef.current = merged
          setThreads(merged)
          setActiveChatId((current) => {
            const target = current ?? loadActiveChatId(nextScope)
            return target && merged.some((item) => item.id === target) ? target : null
          })
        })()
      }
    })

    return () => {
      active = false
      unsubscribe()
      capture.current?.abort()
      abortController.current?.abort()
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      if (feedbackNoticeTimerRef.current !== null) {
        window.clearTimeout(feedbackNoticeTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
    document.title =
      language === 'hi'
        ? 'QURA AI — आपका AI डेटा एनालिस्ट'
        : 'QURA AI — Talk Data. See Insights.'
  }, [language])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0b0f17' : '#f8fafc')
    }
  }, [theme])

  useEffect(() => {
    const dialog = settingsDialog.current
    if (!dialog) return
    if (settingsOpen && !dialog.open) {
      dialog.showModal()
    } else if (!settingsOpen && dialog.open) {
      dialog.close()
    }
  }, [settingsOpen])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [query, hasConversation])

  useEffect(() => {
    if (!hasConversation) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    threadEndRef.current?.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'end',
    })
  }, [hasConversation, activeThread?.messages.length, isGenerating])

  function stopVoice() {
    const speech = capture.current
    capture.current = null
    speech?.abort()
    setListening(false)
    setVoiceNote('')
  }

  function switchLanguage(next: Language) {
    if (next === language) return
    stopVoice()
    setLanguage(next)
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next)
    } catch {
      // Ignore storage restrictions.
    }
  }

  function selectTheme(next: Theme) {
    setTheme(next)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Ignore storage restrictions.
    }
  }

  function toggleVoice() {
    if (listening) return stopVoice()
    setVoiceNote('')
    setListening(true)
    const browser = window as Window & {
      SpeechRecognition?: new () => VoiceCapture
      webkitSpeechRecognition?: new () => VoiceCapture
    }
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Recognition) {
      setVoiceNote(text.unsupported)
      setListening(false)
      return
    }
    const speech = new Recognition()
    speech.lang = language === 'hi' ? 'hi-IN' : 'en-IN'
    speech.interimResults = true
    speech.onresult = ({ results }) => {
      if (capture.current === speech) {
        setQuery(Array.from(results, (item) => item[0].transcript).join(' '))
      }
    }
    speech.onend = () => {
      if (capture.current !== speech) return
      capture.current = null
      setListening(false)
    }
    speech.onerror = ({ error }) => {
      if (capture.current !== speech) return
      setListening(false)
      if (error !== 'aborted') {
        setVoiceNote(error === 'not-allowed' ? text.permission : text.noSpeech)
      }
    }
    capture.current = speech
    try {
      speech.start()
    } catch {
      capture.current = null
      setListening(false)
      setVoiceNote(text.failed)
    }
  }

  function persistThreadUpdate(
    targetChatId: string,
    updater: (existing: ChatThread | undefined) => ChatThread,
    scopeSnapshot: string,
    userSnapshot: AuthUser | null,
  ) {
    const current = threadsRef.current
    const existing = current.find((item) => item.id === targetChatId)
    const nextThread = updater(existing)
    const nextList = sortThreads([
      nextThread,
      ...current.filter((item) => item.id !== targetChatId),
    ])
    threadsRef.current = nextList
    setThreads(nextList)
    saveLocalThreads(scopeSnapshot, nextList)

    if (isCloudSyncUser(userSnapshot)) {
      void syncCloudThread(userSnapshot.uid, nextThread)
    }
  }

  async function runAnalysis(rawQuestion: string) {
    const value = rawQuestion.trim()
    if (!value) {
      textareaRef.current?.focus()
      return
    }
    stopVoice()
    abortController.current?.abort()
    const controller = new AbortController()
    abortController.current = controller

    const scopeSnapshot = storageScope
    const userSnapshot = authUser
    const targetChatId = activeChatId ?? createThreadId()
    const now = Date.now()
    const effectiveTarget: DatasetTarget =
      showroomDemoOptIn && datasetTarget === 'showroom' ? 'showroom' : 'workspace'
    const workspaceReadyForQuery =
      effectiveTarget === 'workspace' && Boolean(usageStatus?.workspace_ready)
    const workspaceTokens = (usageStatus?.tables ?? []).flatMap((tbl) => [
      tbl.table_name,
      ...tbl.columns,
    ])
    const intentMode = classifyPromptIntent(value, {
      hasActiveWorkspace: workspaceReadyForQuery,
      workspaceTokens,
    })

    const userMsg: PersistedChatMessage = {
      id: `msg_${now}_${++msgSeq.current}`,
      role: 'user',
      mode: intentMode,
      content: value,
      createdAt: now,
    }

    setQuery('')
    setDislikeDraft(null)
    setFeedbackNotice(null)
    setActiveChatId(targetChatId)
    saveActiveChatId(scopeSnapshot, targetChatId)

    if (intentMode === 'chat') {
      if (!resolveChatEndpoint()) {
        setPendingQuery(null)
        const replyAt = Date.now()
        const chatReply: PersistedChatMessage = {
          id: `msg_${replyAt}_${++msgSeq.current}`,
          role: 'assistant',
          mode: 'chat',
          content: buildChatReply(value, language),
          createdAt: replyAt,
        }

        persistThreadUpdate(
          targetChatId,
          (existing) =>
            existing
              ? {
                  ...existing,
                  updatedAt: replyAt,
                  language,
                  messages: [...existing.messages, userMsg, chatReply],
                }
              : {
                  id: targetChatId,
                  title: createThreadTitle(value),
                  updatedAt: replyAt,
                  language,
                  messages: [userMsg, chatReply],
                },
          scopeSnapshot,
          userSnapshot,
        )
        return
      }

      setPendingQuery({ chatId: targetChatId, question: value })
      persistThreadUpdate(
        targetChatId,
        (existing) =>
          existing
            ? {
                ...existing,
                updatedAt: now,
                language,
                messages: [...existing.messages, userMsg],
              }
            : {
                id: targetChatId,
                title: createThreadTitle(value),
                updatedAt: now,
                language,
                messages: [userMsg],
              },
        scopeSnapshot,
        userSnapshot,
      )

      try {
        const chatOutcome = await executeChat(value, {
          language,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return

        const replyAt = Date.now()
        const chatReply: PersistedChatMessage = {
          id: `msg_${replyAt}_${++msgSeq.current}`,
          role: 'assistant',
          mode: 'chat',
          content: chatOutcome.reply,
          createdAt: replyAt,
        }

        persistThreadUpdate(
          targetChatId,
          (existing) =>
            existing
              ? {
                  ...existing,
                  updatedAt: replyAt,
                  language,
                  messages: [...existing.messages, chatReply],
                }
              : {
                  id: targetChatId,
                  title: createThreadTitle(value),
                  updatedAt: replyAt,
                  language,
                  messages: [userMsg, chatReply],
                },
          scopeSnapshot,
          userSnapshot,
        )
      } catch (error) {
        if (controller.signal.aborted) return
        const replyAt = Date.now()
        const chatReply: PersistedChatMessage = {
          id: `msg_${replyAt}_${++msgSeq.current}`,
          role: 'assistant',
          mode: 'chat',
          content: buildChatReply(value, language),
          createdAt: replyAt,
        }

        persistThreadUpdate(
          targetChatId,
          (existing) =>
            existing
              ? {
                  ...existing,
                  updatedAt: replyAt,
                  language,
                  messages: [...existing.messages, chatReply],
                }
              : {
                  id: targetChatId,
                  title: createThreadTitle(value),
                  updatedAt: replyAt,
                  language,
                  messages: [userMsg, chatReply],
                },
          scopeSnapshot,
          userSnapshot,
        )
      } finally {
        if (abortController.current === controller) {
          setPendingQuery(null)
        }
      }
      return
    }

    if (effectiveTarget === 'workspace' && usageStatus && !usageStatus.workspace_ready) {
      setPendingQuery(null)
      const errAt = Date.now()
      const uploadErrMsg: PersistedChatMessage = {
        id: `msg_${errAt}_${++msgSeq.current}`,
        role: 'assistant',
        mode: 'chat',
        content: text.uploadFirstError,
        createdAt: errAt,
        error: text.uploadFirstError,
      }
      persistThreadUpdate(
        targetChatId,
        (existing) =>
          existing
            ? {
                ...existing,
                updatedAt: errAt,
                language,
                messages: [...existing.messages, userMsg, uploadErrMsg],
              }
            : {
                id: targetChatId,
                title: createThreadTitle(value),
                updatedAt: errAt,
                language,
                messages: [userMsg, uploadErrMsg],
              },
        scopeSnapshot,
        userSnapshot,
      )
      return
    }

    setPendingQuery({ chatId: targetChatId, question: value })

    persistThreadUpdate(
      targetChatId,
      (existing) =>
        existing
          ? {
              ...existing,
              updatedAt: now,
              language,
              messages: [...existing.messages, userMsg],
            }
          : {
              id: targetChatId,
              title: createThreadTitle(value),
              updatedAt: now,
              language,
              messages: [userMsg],
            },
      scopeSnapshot,
      userSnapshot,
    )

    try {
      const nextOutcome = await executeQuery(value, {
        language,
        signal: controller.signal,
        dataset: effectiveTarget,
      })
      if (controller.signal.aborted) return

      const doneAt = Date.now()
      const assistantMsg: PersistedChatMessage = {
        id: `msg_${doneAt}_${++msgSeq.current}`,
        role: 'assistant',
        mode: 'sql',
        content: nextOutcome.response.summary,
        createdAt: doneAt,
        outcome: nextOutcome,
      }

      persistThreadUpdate(
        targetChatId,
        (existing) =>
          existing
            ? {
                ...existing,
                updatedAt: doneAt,
                language,
                messages: [...existing.messages, assistantMsg],
              }
            : {
                id: targetChatId,
                title: createThreadTitle(value),
                updatedAt: doneAt,
                language,
                messages: [userMsg, assistantMsg],
              },
        scopeSnapshot,
        userSnapshot,
      )
      void fetchUsageStatus().then((nextUsage) => {
        if (nextUsage) setUsageStatus(nextUsage)
      })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof QueryApiError && error.isQuotaError) {
        void fetchUsageStatus().then((nextUsage) => {
          if (nextUsage) setUsageStatus(nextUsage)
        })
      }
      const errAt = Date.now()
      const errorText =
        error instanceof QueryApiError
          ? error.message
          : error instanceof Error && error.message
            ? error.message
            : 'Failed to execute analytics query.'

      const errorMsg: PersistedChatMessage = {
        id: `msg_${errAt}_${++msgSeq.current}`,
        role: 'assistant',
        mode: 'chat',
        content: errorText,
        createdAt: errAt,
        error: errorText,
      }

      persistThreadUpdate(
        targetChatId,
        (existing) =>
          existing
            ? {
                ...existing,
                updatedAt: errAt,
                language,
                messages: [...existing.messages, errorMsg],
              }
            : {
                id: targetChatId,
                title: createThreadTitle(value),
                updatedAt: errAt,
                language,
                messages: [userMsg, errorMsg],
              },
        scopeSnapshot,
        userSnapshot,
      )
    } finally {
      if (abortController.current === controller) {
        setPendingQuery(null)
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void runAnalysis(query)
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (!isGenerating) {
        void runAnalysis(query)
      }
    }
  }

  async function handleCopyMessage(msgId: string, content: string) {
    if (!content) return
    try {
      await navigator.clipboard.writeText(content)
      setCopiedId(msgId)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((current) => (current === msgId ? null : current))
      }, 2000)
    } catch {
      // Clipboard API unavailable or blocked.
    }
  }

  function handleEditPrompt(content: string) {
    setQuery(content)
    window.setTimeout(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }, 0)
  }

  function handleRetryAssistant(assistantIndex: number) {
    if (!activeThread || isGenerating) return
    const promptText = findPrecedingUserQuestion(activeThread.messages, assistantIndex)
    if (!promptText.trim()) return

    setDislikeDraft(null)
    setFeedbackNotice(null)

    if (assistantIndex === activeThread.messages.length - 1) {
      const priorUserMsg = activeThread.messages[assistantIndex - 1]
      if (priorUserMsg?.role === 'user') {
        const truncated = activeThread.messages.slice(0, assistantIndex - 1)
        const targetChatId = activeThread.id
        persistThreadUpdate(
          targetChatId,
          (existing) => ({
            id: targetChatId,
            title: existing?.title ?? createThreadTitle(promptText),
            updatedAt: Date.now(),
            language,
            messages: truncated,
          }),
          storageScope,
          authUser,
        )
      }
    }

    void runAnalysis(promptText)
  }

  function showFeedbackNotice(
    targetChatId: string,
    msgId: string,
    message: string,
    durationMs = 4500,
  ) {
    setFeedbackNotice({ chatId: targetChatId, msgId, message })
    if (feedbackNoticeTimerRef.current !== null) {
      window.clearTimeout(feedbackNoticeTimerRef.current)
    }
    feedbackNoticeTimerRef.current = window.setTimeout(() => {
      setFeedbackNotice((current) =>
        current && current.chatId === targetChatId && current.msgId === msgId ? null : current,
      )
    }, durationMs)
  }

  function clearFeedbackNotice(msgId: string) {
    if (feedbackNoticeTimerRef.current !== null) {
      window.clearTimeout(feedbackNoticeTimerRef.current)
      feedbackNoticeTimerRef.current = null
    }
    setFeedbackNotice((current) => (current && current.msgId === msgId ? null : current))
  }

  function updateMessageFeedback(
    targetChatId: string,
    msgId: string,
    nextFeedback: MessageFeedback | undefined,
  ) {
    const now = Date.now()
    persistThreadUpdate(
      targetChatId,
      (existing) => {
        if (!existing) {
          return {
            id: targetChatId,
            title: 'Untitled chat',
            updatedAt: now,
            language,
            messages: [],
          }
        }
        return {
          ...existing,
          updatedAt: now,
          messages: existing.messages.map((item) => {
            if (item.id !== msgId) return item
            if (!nextFeedback) {
              const { feedback: _removed, ...rest } = item
              return rest
            }
            return {
              ...item,
              feedback: nextFeedback,
            }
          }),
        }
      },
      storageScope,
      authUser,
    )
  }

  function handleLikeMessage(msg: PersistedChatMessage, msgIndex: number) {
    if (!activeThread) return
    const targetChatId = activeThread.id
    if (dislikeDraft?.msgId === msg.id) {
      setDislikeDraft(null)
    }

    if (msg.feedback?.rating === 'up') {
      updateMessageFeedback(targetChatId, msg.id, undefined)
      clearFeedbackNotice(msg.id)
      return
    }

    const updatedAt = Date.now()
    const nextFeedback: MessageFeedback = {
      rating: 'up',
      updatedAt,
    }
    updateMessageFeedback(targetChatId, msg.id, nextFeedback)

    const replyLang = resolveMessageFeedbackLanguage(
      activeThread.messages,
      msgIndex,
      msg,
      language,
    )
    showFeedbackNotice(targetChatId, msg.id, feedbackMessages[replyLang].likeThanks, 4000)

    submitFeedbackNonBlocking({
      chatId: targetChatId,
      messageId: msg.id,
      rating: 'up',
      mode: msg.mode,
      question: findPrecedingUserQuestion(activeThread.messages, msgIndex) || undefined,
      sql: msg.outcome?.response.sql || undefined,
      updatedAt,
    })
  }

  function handleDislikeClick(msg: PersistedChatMessage) {
    if (!activeThread) return
    const targetChatId = activeThread.id
    clearFeedbackNotice(msg.id)

    if (msg.feedback?.rating === 'down') {
      updateMessageFeedback(targetChatId, msg.id, undefined)
      setDislikeDraft((current) => (current?.msgId === msg.id ? null : current))
      return
    }

    const updatedAt = Date.now()
    updateMessageFeedback(targetChatId, msg.id, {
      rating: 'down',
      updatedAt,
    })
    setDislikeDraft({
      chatId: targetChatId,
      msgId: msg.id,
      reasons: [],
      comment: '',
    })
  }

  function handleToggleDislikeReason(reasonId: string) {
    setDislikeDraft((current) => {
      if (!current) return current
      const exists = current.reasons.includes(reasonId)
      return {
        ...current,
        reasons: exists
          ? current.reasons.filter((item) => item !== reasonId)
          : [...current.reasons, reasonId],
      }
    })
  }

  function handleDislikeSubmit(
    msg: PersistedChatMessage,
    msgIndex: number,
    skipped = false,
  ) {
    if (!activeThread) return
    const targetChatId = activeThread.id
    const activeDraft =
      dislikeDraft && dislikeDraft.chatId === targetChatId && dislikeDraft.msgId === msg.id
        ? dislikeDraft
        : null

    const reasons = !skipped && activeDraft ? activeDraft.reasons : []
    const comment = !skipped && activeDraft ? activeDraft.comment.trim() : ''
    const updatedAt = Date.now()

    const nextFeedback: MessageFeedback = {
      rating: 'down',
      submitted: true,
      updatedAt,
    }
    if (reasons.length > 0) {
      nextFeedback.reasons = reasons
    }
    if (comment) {
      nextFeedback.comment = comment
    }

    updateMessageFeedback(targetChatId, msg.id, nextFeedback)
    setDislikeDraft(null)

    const replyLang = resolveMessageFeedbackLanguage(
      activeThread.messages,
      msgIndex,
      msg,
      language,
    )
    const msgText = skipped
      ? feedbackMessages[replyLang].skipThanks
      : feedbackMessages[replyLang].submitThanks
    showFeedbackNotice(targetChatId, msg.id, msgText, 5500)

    submitFeedbackNonBlocking({
      chatId: targetChatId,
      messageId: msg.id,
      rating: 'down',
      reasons: reasons.length > 0 ? reasons : undefined,
      comment: comment || undefined,
      mode: msg.mode,
      question: findPrecedingUserQuestion(activeThread.messages, msgIndex) || undefined,
      sql: msg.outcome?.response.sql || undefined,
      updatedAt,
    })
  }

  function startNewChat() {
    stopVoice()
    abortController.current?.abort()
    setPendingQuery(null)
    setDislikeDraft(null)
    setFeedbackNotice(null)
    setQuery('')
    setActiveChatId(null)
    saveActiveChatId(storageScope, null)
    window.setTimeout(() => textareaRef.current?.focus(), 0)
  }

  function selectThread(chatId: string) {
    stopVoice()
    abortController.current?.abort()
    setPendingQuery(null)
    setDislikeDraft(null)
    setFeedbackNotice(null)
    setQuery('')
    setActiveChatId(chatId)
    saveActiveChatId(storageScope, chatId)
  }

  function removeThread(chatId: string) {
    if (pendingQuery?.chatId === chatId) {
      abortController.current?.abort()
      setPendingQuery(null)
    }
    if (dislikeDraft?.chatId === chatId) {
      setDislikeDraft(null)
    }
    if (feedbackNotice?.chatId === chatId) {
      setFeedbackNotice(null)
    }
    const next = threadsRef.current.filter((item) => item.id !== chatId)
    threadsRef.current = next
    setThreads(next)
    saveLocalThreads(storageScope, next)
    if (activeChatId === chatId) {
      setActiveChatId(null)
      saveActiveChatId(storageScope, null)
    }
    if (isCloudSyncUser(authUser)) {
      void deleteCloudThread(authUser.uid, chatId)
    }
  }

  const userInitial = (authUser?.displayName || 'A').charAt(0).toUpperCase()
  const workspaceTables = usageStatus?.tables ?? []
  const hasWorkspaceTables = workspaceTables.length > 0
  const promptsRemaining = usageStatus?.prompts_remaining ?? 15
  const promptsLimit = usageStatus?.prompts_limit ?? 15
  const currentPlan = usageStatus?.plan ?? 'free'

  function handleWorkspaceUploaded(res: UploadWorkspaceResponse) {
    setUsageStatus(res.usage)
    setDatasetTarget('workspace')
  }

  function handleWorkspaceDeleted(res: DeleteWorkspaceTableResponse) {
    setUsageStatus(res.usage)
    if (res.tables.length === 0 && showroomDemoOptIn && datasetTarget === 'showroom') {
      setDatasetTarget('showroom')
    } else {
      setDatasetTarget('workspace')
    }
  }

  function handleQuickWorkspacePrompt(promptText: string) {
    setDatasetTarget('workspace')
    void runAnalysis(promptText)
  }

  function toggleLegacyShowroomOptIn(enabled: boolean) {
    setShowroomDemoOptIn(enabled)
    try {
      window.localStorage.setItem(SHOWROOM_DEMO_STORAGE_KEY, String(enabled))
    } catch {
      // Ignore storage restrictions.
    }
    setDatasetTarget(enabled && !hasWorkspaceTables ? 'showroom' : 'workspace')
  }

  const starterChips =
    showroomDemoOptIn && datasetTarget === 'showroom'
      ? legacyShowroomPrompts
      : hasWorkspaceTables
        ? [
            {
              icon: 'sales' as const,
              color: 'bg-[#eaf2ff] text-[#225cc4] dark:bg-blue-950/80 dark:text-blue-200',
              hi: `${workspaceTables[0].table_name} के टॉप 10 रिकॉर्ड`,
              en: `Top 10 rows from ${workspaceTables[0].table_name}`,
            },
            {
              icon: 'trend' as const,
              color: 'bg-[#e7f5ec] text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200',
              hi: `${workspaceTables[0].table_name} का सारांश और कुल योग`,
              en: `Summarize key totals in ${workspaceTables[0].table_name}`,
            },
            ...genericBusinessPrompts.slice(2),
          ]
        : genericBusinessPrompts

  const datasetPill =
    hasWorkspaceTables || showroomDemoOptIn ? (
      <div className="mb-2 flex flex-wrap items-center justify-center gap-1.5 text-xs">
        <div
          role="group"
          aria-label="Active dataset"
          className="inline-flex items-center gap-1 rounded-full border border-slate-200/85 bg-white/85 p-0.5 dark:border-white/[0.08] dark:bg-[#131822]"
        >
          <button
            type="button"
            aria-pressed={datasetTarget !== 'showroom'}
            onClick={() => setDatasetTarget('workspace')}
            className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              datasetTarget !== 'showroom'
                ? 'bg-[#2864ce] text-white dark:bg-cyan-500/20 dark:text-cyan-200'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {text.datasetWorkspace} ({workspaceTables.length})
          </button>
          {showroomDemoOptIn && (
            <button
              type="button"
              aria-pressed={datasetTarget === 'showroom'}
              onClick={() => setDatasetTarget('showroom')}
              className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                datasetTarget === 'showroom'
                  ? 'bg-[#2864ce] text-white dark:bg-cyan-500/20 dark:text-cyan-200'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {text.datasetShowroom}
            </button>
          )}
        </div>
      </div>
    ) : null

  const composer = (
    <div
      data-loading={isGenerating ? 'true' : 'false'}
      className="qura-composer-shell bg-slate-200/90 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-white/[0.09] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
    >
      <form
        onSubmit={submit}
        role="search"
        className="relative z-[1] flex w-full items-end gap-2 rounded-[22.5px] bg-white py-2 pr-2 pl-4 backdrop-blur-md transition-colors duration-200 sm:gap-2.5 sm:pr-2.5 sm:pl-5 dark:bg-[#0b111d]"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleComposerKeyDown}
          onFocus={() => {
            if (listening) stopVoice()
          }}
          aria-label={text.placeholder}
          placeholder={listening ? text.listening : text.placeholder}
          className={`max-h-40 min-h-[40px] min-w-0 flex-1 resize-none bg-transparent py-2 text-[15px] leading-6 placeholder:text-slate-400 focus-visible:outline-hidden sm:text-[16px] dark:placeholder:text-slate-400 ${
            language === 'hi' ? 'pt-2.5' : ''
          }`}
        />
        <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
          <button
            type="button"
            aria-label={listening ? text.stop : text.start}
            aria-pressed={listening}
            onClick={toggleVoice}
            className={`relative isolate grid size-9 cursor-pointer place-items-center rounded-full transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-105 active:scale-95 sm:size-10 ${
              listening
                ? 'bg-cyan-500/15 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-slate-100'
            }`}
          >
            {listening && (
              <span className="absolute inset-1 -z-10 animate-ping rounded-full bg-cyan-400/25 motion-reduce:animate-none" />
            )}
            <Icon name={listening ? 'stop' : 'mic'} className="size-[18px]" />
          </button>
          <button
            type="submit"
            disabled={isGenerating}
            aria-label={text.search}
            className="grid size-9 cursor-pointer place-items-center rounded-full bg-gradient-to-tr from-[#2864ce] to-cyan-500 text-white shadow-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-105 hover:opacity-95 active:scale-95 disabled:cursor-wait disabled:opacity-60 sm:size-10"
          >
            <Icon name="send" className="size-[18px]" />
          </button>
        </div>
      </form>
    </div>
  )

  return (
    <div
      data-theme={theme}
      className={`flex min-h-dvh flex-col bg-[#f8fafc] text-[#182236] transition-colors duration-200 dark:bg-[#0b0f17] dark:text-slate-100 dark:scheme-dark ${
        language === 'hi' ? 'font-hindi' : 'font-sans'
      }`}
    >
      <AmbientBackdrop subtle={hasConversation} />

      <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-slate-200/75 bg-white/80 px-4 backdrop-blur-md transition-colors duration-200 sm:px-8 lg:px-12 dark:border-white/[0.06] dark:bg-[#0b0f17]/80">
        <button
          type="button"
          onClick={startNewChat}
          lang="en"
          aria-label="QURA AI home"
          className="flex min-h-10 shrink-0 cursor-pointer items-center rounded-xl font-sans transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-90 active:scale-[0.98]"
        >
          <img
            src={theme === 'dark' ? '/qura-logo-horizontal.png' : '/qura-logo-horizontal-light.png'}
            alt="QURA AI — Talk Data. See Insights."
            width={120}
            height={44}
            className="h-9 w-auto shrink-0 object-contain sm:h-10"
          />
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {hasConversation && (
            <button
              type="button"
              onClick={startNewChat}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/75 px-3 text-xs font-semibold text-slate-600 transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-200 dark:hover:bg-white/[0.08]"
            >
              <Icon name="plus" className="size-3.5" />
              <span className="hidden sm:inline">{text.newChat}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            aria-label={text.uploadData}
            aria-haspopup="dialog"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/75 px-2.5 text-xs font-semibold text-[#182236] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-blue-400/60 hover:bg-slate-100 active:scale-95 sm:px-3 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:bg-white/[0.08]"
          >
            <Icon name="upload" className="size-3.5 text-[#2864ce] dark:text-cyan-300" />
            <span className="hidden md:inline">{text.uploadShort}</span>
            {hasWorkspaceTables && (
              <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#245bb7] dark:text-cyan-300">
                {workspaceTables.length}
              </span>
            )}
          </button>

          <span
            aria-label={text.quotaStatusLabel(promptsRemaining, promptsLimit)}
            title={text.quotaStatusLabel(promptsRemaining, promptsLimit)}
            className={`inline-flex h-9 items-center rounded-full border px-2.5 text-xs font-semibold tabular-nums sm:px-3 ${
              promptsRemaining === 0
                ? 'border-rose-400/50 bg-rose-500/12 text-rose-700 dark:border-rose-400/45 dark:text-rose-200'
                : promptsRemaining <= 3 && currentPlan === 'free'
                  ? 'border-amber-400/50 bg-amber-500/12 text-amber-800 dark:border-amber-400/40 dark:text-amber-200'
                  : 'border-slate-200/90 bg-white/75 text-[#536178] dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-300'
            }`}
          >
            {currentPlan === 'pro'
              ? text.quotaPro(promptsRemaining)
              : text.quotaLeft(promptsRemaining, promptsLimit)}
          </span>

          <button
            type="button"
            onClick={() => setUpgradeOpen(true)}
            aria-label={text.upgrade}
            aria-haspopup="dialog"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-tr from-[#2864ce] to-cyan-500 px-3 text-xs font-bold text-white shadow-xs transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:opacity-95 active:scale-95"
          >
            <Icon name="sparkle" className="size-3.5" />
            <span>{text.upgrade}</span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            aria-label={text.history}
            aria-haspopup="dialog"
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/70 px-3 text-xs font-semibold text-[#536178] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-300 dark:hover:bg-white/[0.08]"
          >
            <Icon name="history" className="size-[17px]" />
            {threads.length > 0 && (
              <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-[#285cb5] dark:text-cyan-300">
                {threads.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => selectTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? text.switchToLight : text.switchToDark}
            aria-pressed={theme === 'dark'}
            className="grid size-10 cursor-pointer place-items-center rounded-full border border-slate-200/90 bg-white/70 text-[#536178] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-300 dark:hover:bg-white/[0.08]"
          >
            <Icon name={theme === 'dark' ? 'light' : 'dark'} className="size-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={text.settings}
            aria-haspopup="dialog"
            className="grid size-10 cursor-pointer place-items-center rounded-full border border-slate-200/90 bg-white/70 text-[#536178] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:rotate-45 hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-300 dark:hover:bg-white/[0.08]"
          >
            <Icon name="settings" className="size-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            aria-label={text.profile}
            aria-haspopup="dialog"
            className="flex h-10 cursor-pointer items-center gap-2 rounded-full border border-slate-200/90 bg-white/80 px-3 font-sans text-sm font-semibold text-[#285ab3] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-100 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-100 dark:hover:bg-white/[0.08]"
          >
            <span className="grid size-6 place-items-center rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 text-xs font-bold text-slate-950">
              {authUser ? userInitial : 'Q'}
            </span>
            <span className="hidden max-w-[140px] truncate sm:inline">
              {authUser ? authUser.displayName : text.signIn}
            </span>
          </button>
        </div>
      </header>

      <main className="relative z-[1] flex flex-1 flex-col">
        {!hasConversation ? (
          <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6">
            <div className="qura-enter relative grid size-16 place-items-center sm:size-[76px]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-6 rounded-full bg-[radial-gradient(circle,rgba(34,211,238,0.22)_0%,rgba(59,130,246,0.10)_45%,transparent_72%)]"
              />
              <div className="qura-sheen relative grid size-full place-items-center overflow-hidden rounded-2xl">
                <img
                  src="/qura-icon.png"
                  alt="QURA AI"
                  width={64}
                  height={64}
                  className="size-14 object-contain sm:size-16"
                />
              </div>
            </div>

            <h1 className="qura-enter qura-enter-delay-1 mt-6 text-center text-[clamp(28px,6vw,46px)] leading-[1.16] font-bold tracking-[-0.035em]">
              {text.heading}
            </h1>
            <p className="qura-enter qura-enter-delay-2 mt-3 max-w-[560px] text-center text-base leading-7 text-slate-600 sm:text-[17px] dark:text-slate-400">
              {text.subtitle}
            </p>

            <div className="qura-enter qura-enter-delay-3 mt-7 w-full max-w-[720px]">
              {!hasWorkspaceTables && !showroomDemoOptIn && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-500/30 bg-white/90 px-4 py-3 shadow-xs dark:border-cyan-400/25 dark:bg-[#131822]/90">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#182236] dark:text-slate-100">
                      {text.uploadFirstTitle}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {text.uploadFirstDesc}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#2864ce] to-cyan-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-[transform,opacity] duration-150 hover:opacity-95 active:scale-[0.97]"
                  >
                    <Icon name="upload" className="size-3.5" />
                    <span>{text.uploadData}</span>
                  </button>
                </div>
              )}

              {datasetPill}
              {composer}

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-1.5 text-xs font-semibold text-[#225cc4] transition-[transform,border-color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-cyan-400/70 hover:bg-cyan-500/15 active:scale-[0.97] sm:text-sm dark:border-cyan-400/30 dark:bg-cyan-400/10 dark:text-cyan-200 dark:hover:border-cyan-400/60"
                >
                  <Icon name="upload" className="size-3.5" />
                  <span>{text.uploadData}</span>
                </button>
                {starterChips.map((item) => (
                  <button
                    key={item.en}
                    type="button"
                    onClick={() => {
                      if (!hasWorkspaceTables && !(showroomDemoOptIn && datasetTarget === 'showroom')) {
                        setUploadOpen(true)
                        return
                      }
                      void runAnalysis(item[language])
                    }}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-slate-200/80 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-[#182236] transition-[transform,border-color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-blue-400/70 hover:bg-white active:scale-[0.97] sm:text-sm dark:border-white/[0.08] dark:bg-[#131822]/85 dark:text-slate-200 dark:hover:border-cyan-400/45 dark:hover:bg-[#182030]"
                  >
                    <span className={`grid size-5 place-items-center rounded-full ${item.color}`}>
                      <Icon name={item.icon} className="size-3" />
                    </span>
                    <span>{item[language]}</span>
                  </button>
                ))}
              </div>

              {!hasWorkspaceTables && !showroomDemoOptIn && (
                <div className="mt-3 text-center">
                  <button
                    type="button"
                    onClick={() => toggleLegacyShowroomOptIn(true)}
                    className="cursor-pointer text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-4 transition-colors hover:text-[#245bb7] dark:text-slate-400 dark:decoration-slate-600 dark:hover:text-cyan-300"
                  >
                    {text.enableLegacyDemo}
                  </button>
                </div>
              )}

              <div aria-live="polite">
                {listening && (
                  <p className="mt-3 flex items-center justify-center gap-2 text-sm font-semibold text-cyan-600 dark:text-cyan-300">
                    <span className="size-2 animate-pulse rounded-full bg-cyan-400" />
                    {text.listening}
                  </p>
                )}
                {voiceNote && (
                  <p className="mt-2 text-center text-sm text-slate-500 dark:text-slate-400">
                    {voiceNote}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col px-4 pt-6 sm:px-6">
            <div className="flex flex-1 flex-col gap-5 pb-8">
              {activeThread?.messages.map((msg, msgIndex) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="qura-msg-in group flex flex-col items-end gap-1.5">
                    <div className="select-text ml-auto max-w-[84%] rounded-2xl rounded-br-md bg-[#2864ce] px-4 py-2.5 text-[15px] leading-6 whitespace-pre-wrap text-white shadow-xs dark:border dark:border-cyan-400/20 dark:bg-[#172235] dark:text-slate-100">
                      {msg.content}
                    </div>
                    <div className="flex items-center gap-1 opacity-85 transition-opacity duration-150 sm:opacity-70 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => void handleCopyMessage(msg.id, msg.content)}
                        aria-label={copiedId === msg.id ? text.copied : text.copyMessage}
                        title={copiedId === msg.id ? text.copied : text.copyMessage}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-200/70 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
                      >
                        <Icon
                          name={copiedId === msg.id ? 'check' : 'copy'}
                          className={`size-3.5 ${
                            copiedId === msg.id ? 'text-emerald-500 dark:text-emerald-400' : ''
                          }`}
                        />
                        <span>{copiedId === msg.id ? text.copied : text.copyMessage}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditPrompt(msg.content)}
                        aria-label={text.editPrompt}
                        title={text.editPrompt}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-200/70 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
                      >
                        <Icon name="edit" className="size-3.5" />
                        <span>{text.editPrompt}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="qura-msg-in group flex items-start gap-3">
                    <div className="mt-1 grid size-8 shrink-0 place-items-center rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#131822]">
                      <img
                        src="/qura-icon.png"
                        alt="QURA AI"
                        width={20}
                        height={20}
                        className="size-5 object-contain"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      {msg.error ? (
                        <div
                          role="alert"
                          className="select-text flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#f5c2bc] bg-[#fcece9] px-4 py-3 text-sm font-medium text-[#b33c30] dark:border-red-500/35 dark:bg-red-950/50 dark:text-red-200"
                        >
                          <span>{msg.error}</span>
                          <div className="flex flex-wrap items-center gap-2">
                            {/upload.*csv|excel|dataset/i.test(msg.error) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setUploadOpen(true)}
                                  className="cursor-pointer rounded-xl bg-[#2864ce] px-3 py-1 text-xs font-bold text-white hover:opacity-95 dark:bg-cyan-500 dark:text-slate-950"
                                >
                                  {text.uploadData}
                                </button>
                                {!showroomDemoOptIn && (
                                  <button
                                    type="button"
                                    onClick={() => toggleLegacyShowroomOptIn(true)}
                                    className="cursor-pointer rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-[#131822] dark:text-slate-200"
                                  >
                                    {text.enableLegacyDemo}
                                  </button>
                                )}
                              </>
                            )}
                            {/quota|limit|upgrade/i.test(msg.error) && (
                              <button
                                type="button"
                                onClick={() => setUpgradeOpen(true)}
                                className="cursor-pointer rounded-xl bg-[#2864ce] px-3 py-1 text-xs font-bold text-white hover:opacity-95 dark:bg-cyan-500 dark:text-slate-950"
                              >
                                {text.upgrade}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : msg.mode === 'sql' && msg.outcome ? (
                        <ChartRenderer
                          result={msg.outcome.response}
                          source={msg.outcome.source}
                          isMock={msg.outcome.isMock}
                          language={language}
                          reportPrompt={findPrecedingUserQuestion(activeThread.messages, msgIndex)}
                          reportName={
                            findPrecedingUserQuestion(activeThread.messages, msgIndex) ||
                            activeThread.title
                          }
                          embedded
                        />
                      ) : (
                        <div className="select-text rounded-2xl border border-slate-200/80 bg-white/95 px-4 py-3 text-[15px] leading-6 whitespace-pre-wrap text-[#182236] dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-100">
                          {msg.content}
                        </div>
                      )}

                      <div className="mt-1.5 flex flex-wrap items-center gap-1 opacity-85 transition-opacity duration-150 sm:opacity-75 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyMessage(
                              msg.id,
                              msg.outcome?.response.summary || msg.error || msg.content,
                            )
                          }
                          aria-label={copiedId === msg.id ? text.copied : text.copyMessage}
                          title={copiedId === msg.id ? text.copied : text.copyMessage}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-200/70 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
                        >
                          <Icon
                            name={copiedId === msg.id ? 'check' : 'copy'}
                            className={`size-3.5 ${
                              copiedId === msg.id ? 'text-emerald-500 dark:text-emerald-400' : ''
                            }`}
                          />
                          <span>{copiedId === msg.id ? text.copied : text.copyMessage}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => handleRetryAssistant(msgIndex)}
                          aria-label={text.retry}
                          title={text.retry}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-200/70 hover:text-slate-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
                        >
                          <Icon name="retry" className="size-3.5" />
                          <span>{text.retry}</span>
                        </button>

                        <span
                          aria-hidden="true"
                          className="mx-0.5 h-3.5 w-px bg-slate-200 dark:bg-white/[0.09]"
                        />

                        <button
                          type="button"
                          aria-pressed={msg.feedback?.rating === 'up'}
                          aria-label={text.like}
                          title={text.like}
                          onClick={() => handleLikeMessage(msg, msgIndex)}
                          className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 ${
                            msg.feedback?.rating === 'up'
                              ? 'bg-emerald-500/12 text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/30'
                              : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100'
                          }`}
                        >
                          <Icon name="thumbUp" className="size-3.5" />
                        </button>

                        <button
                          type="button"
                          aria-pressed={msg.feedback?.rating === 'down'}
                          aria-expanded={
                            dislikeDraft?.chatId === activeThread?.id &&
                            dislikeDraft?.msgId === msg.id
                          }
                          aria-controls={`feedback-panel-${msg.id}`}
                          aria-label={text.dislike}
                          title={text.dislike}
                          onClick={() => handleDislikeClick(msg)}
                          className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 ${
                            msg.feedback?.rating === 'down'
                              ? 'bg-rose-500/12 text-rose-700 ring-1 ring-inset ring-rose-500/30 dark:bg-rose-400/15 dark:text-rose-300 dark:ring-rose-400/30'
                              : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100'
                          }`}
                        >
                          <Icon name="thumbDown" className="size-3.5" />
                        </button>
                      </div>

                      <FeedbackPanel
                        panelId={`feedback-panel-${msg.id}`}
                        isOpen={
                          dislikeDraft?.chatId === activeThread?.id &&
                          dislikeDraft?.msgId === msg.id
                        }
                        confirmationText={
                          feedbackNotice?.chatId === activeThread?.id &&
                          feedbackNotice?.msgId === msg.id
                            ? feedbackNotice.message
                            : undefined
                        }
                        replyLanguage={resolveMessageFeedbackLanguage(
                          activeThread.messages,
                          msgIndex,
                          msg,
                          language,
                        )}
                        selectedReasons={
                          dislikeDraft?.chatId === activeThread?.id &&
                          dislikeDraft?.msgId === msg.id
                            ? dislikeDraft.reasons
                            : []
                        }
                        comment={
                          dislikeDraft?.chatId === activeThread?.id &&
                          dislikeDraft?.msgId === msg.id
                            ? dislikeDraft.comment
                            : ''
                        }
                        onToggleReason={handleToggleDislikeReason}
                        onCommentChange={(value) =>
                          setDislikeDraft((current) =>
                            current && current.msgId === msg.id
                              ? { ...current, comment: value }
                              : current,
                          )
                        }
                        onSubmit={() => handleDislikeSubmit(msg, msgIndex, false)}
                        onSkip={() => handleDislikeSubmit(msg, msgIndex, true)}
                        onDismissNotice={() => clearFeedbackNotice(msg.id)}
                      />
                    </div>
                  </div>
                ),
              )}

              {isGenerating && (
                <div className="qura-msg-in flex items-start gap-3">
                  <div className="mt-1 grid size-8 shrink-0 place-items-center rounded-xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#131822]">
                    <img
                      src="/qura-icon.png"
                      alt="QURA AI"
                      width={20}
                      height={20}
                      className="size-5 object-contain"
                    />
                  </div>
                  <div
                    role="status"
                    aria-live="polite"
                    className="min-w-0 flex-1 rounded-3xl border border-slate-200/80 bg-white/95 p-5 dark:border-white/[0.08] dark:bg-[#131822]"
                  >
                    <div className="flex items-center gap-2.5 text-sm font-medium text-[#285cb5] dark:text-cyan-300">
                      <span className="size-2 animate-pulse rounded-full bg-cyan-400" />
                      {text.loading}
                    </div>
                    <div className="mt-3.5 grid gap-2.5">
                      <div className="qura-shimmer-line h-3.5 w-3/4 rounded-full" />
                      <div className="qura-shimmer-line h-3.5 w-1/2 rounded-full" />
                      <div className="qura-shimmer-line mt-1 h-28 w-full rounded-2xl" />
                    </div>
                  </div>
                </div>
              )}

              <div ref={threadEndRef} className="h-2" />
            </div>

            <div className="sticky bottom-0 z-10 bg-gradient-to-t from-[#f8fafc] via-[#f8fafc]/95 to-transparent pt-3 pb-3 dark:from-[#0b0f17] dark:via-[#0b0f17]/95">
              {datasetPill}
              {composer}
              <div aria-live="polite">
                {listening && (
                  <p className="mt-2 flex items-center justify-center gap-2 text-xs font-semibold text-cyan-600 dark:text-cyan-300">
                    <span className="size-2 animate-pulse rounded-full bg-cyan-400" />
                    {text.listening}
                  </p>
                )}
                {voiceNote && (
                  <p className="mt-1.5 text-center text-xs text-slate-500 dark:text-slate-400">
                    {voiceNote}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="relative z-[1] py-3.5 text-center text-xs text-slate-500 dark:text-slate-400">
        {text.footer}
      </footer>

      <dialog
        ref={settingsDialog}
        aria-labelledby="settings-panel-title"
        onCancel={(event) => {
          event.preventDefault()
          setSettingsOpen(false)
        }}
        onClick={(event) => {
          if (event.target === settingsDialog.current) setSettingsOpen(false)
        }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-[420px] rounded-3xl border border-slate-200/80 bg-white p-0 text-[#182236] shadow-xl backdrop:bg-slate-950/55 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-100 dark:backdrop:bg-black/65"
      >
        <div className="p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 id="settings-panel-title" className="text-xl font-bold">
              {text.settings}
            </h2>
            <button
              type="button"
              aria-label={text.close}
              onClick={() => setSettingsOpen(false)}
              className="grid size-10 cursor-pointer place-items-center rounded-full text-slate-500 transition-colors duration-150 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.08]"
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="mt-4 grid gap-5">
            <PreferenceGroup label={text.language}>
              {languages.map(({ id, label }) => (
                <PreferenceButton
                  key={id}
                  active={language === id}
                  onClick={() => switchLanguage(id)}
                  lang={id}
                  font={id === 'hi' ? 'font-hindi' : 'font-sans'}
                >
                  {label}
                </PreferenceButton>
              ))}
            </PreferenceGroup>
            <PreferenceGroup label={text.appearance}>
              {themes.map((id) => (
                <PreferenceButton
                  key={id}
                  active={theme === id}
                  onClick={() => selectTheme(id)}
                >
                  <Icon name={id} className="size-[17px]" />
                  {text[id]}
                </PreferenceButton>
              ))}
            </PreferenceGroup>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-100/75 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#0b0f17]">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{text.legacyDemoLabel}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {text.legacyDemoHint}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showroomDemoOptIn}
                aria-label={text.legacyDemoLabel}
                onClick={() => toggleLegacyShowroomOptIn(!showroomDemoOptIn)}
                className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ${
                  showroomDemoOptIn ? 'bg-[#2864ce] dark:bg-cyan-500' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`size-5 rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    showroomDemoOptIn ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-100/75 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#0b0f17]">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{text.planBillingTitle}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {text.planBillingDesc(usageStatus?.plan_label ?? 'Free Starter')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false)
                  setUpgradeOpen(true)
                }}
                aria-haspopup="dialog"
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 text-xs font-semibold text-[#245bb7] transition-[transform,color,background-color,border-color] duration-150 hover:border-blue-400/60 hover:bg-slate-50 active:scale-95 dark:border-white/[0.08] dark:bg-[#131822] dark:text-cyan-200 dark:hover:border-cyan-400/45 dark:hover:bg-white/[0.08]"
              >
                <Icon name="sparkle" className="size-3.5" />
                <span>{text.planBillingAction}</span>
              </button>
            </div>
          </div>
        </div>
      </dialog>

      <HistoryDrawer
        open={historyOpen}
        threads={threads}
        activeChatId={activeChatId}
        cloudSyncActive={cloudSyncActive}
        language={language}
        onSelect={selectThread}
        onNewChat={startNewChat}
        onDelete={removeThread}
        onClose={() => setHistoryOpen(false)}
      />

      <AuthModal
        open={authOpen}
        user={authUser}
        language={language}
        theme={theme}
        onClose={() => setAuthOpen(false)}
      />

      <WorkspaceUploadPanel
        open={uploadOpen}
        language={language}
        usage={usageStatus}
        onUploaded={handleWorkspaceUploaded}
        onDeleted={handleWorkspaceDeleted}
        onOpenUpgrade={() => setUpgradeOpen(true)}
        onQuickPrompt={handleQuickWorkspacePrompt}
        onClose={() => setUploadOpen(false)}
      />

      <UpgradeModal
        open={upgradeOpen}
        language={language}
        usage={usageStatus}
        user={authUser}
        onReopenAfterCheckout={() => setUpgradeOpen(true)}
        onPaymentSuccess={async () => {
          const immediate = await fetchUsageStatus()
          if (immediate) setUsageStatus(immediate)
          window.setTimeout(() => {
            void fetchUsageStatus().then((delayed) => {
              if (delayed) setUsageStatus(delayed)
            })
          }, 2500)
        }}
        onRequireAuth={() => {
          setUpgradeOpen(false)
          setAuthOpen(true)
        }}
        onClose={() => setUpgradeOpen(false)}
      />
    </div>
  )
}
