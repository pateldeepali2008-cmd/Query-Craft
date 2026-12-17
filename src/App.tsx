import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

const paths = {
  search: <><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3 0h6"/></>,
  send: <path d="M12 19V5m-6 6 6-6 6 6"/>,
  sales: <path d="M4 5v15h16m-11-4v-4m5 4V8m5 8v-6"/>,
  trend: <path d="m3 17 6-6 4 4 7-8m-5 0h5v5"/>,
  news: <><rect x="5" y="4" width="15" height="16" rx="2"/><path d="M9 8h7m-7 4h7m-7 4h4"/></>,
  profit: <><circle cx="12" cy="12" r="8.5"/><path d="M9 8.5h6m-6 3h6m-5-3c4 0 4 5 0 5H9l5 3"/></>,
  arrow: <path d="M6 18 18 6M8 6h10v10"/>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  settings: <><path d="m10 3-.7 2.4-1.5.9-2.4-.6-2 3.4 1.7 1.8v2.2l-1.7 1.8 2 3.4 2.4-.6 1.5.9L10 21h4l.7-2.4 1.5-.9 2.4.6 2-3.4-1.7-1.8v-2.2l1.7-1.8-2-3.4-2.4.6-1.5-.9L14 3Z"/><circle cx="12" cy="12" r="2.7"/></>,
  light: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19"/></>,
  dark: <path d="M20.5 15A8.8 8.8 0 0 1 9 3.5 8.8 8.8 0 1 0 20.5 15Z"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
}

function Icon({ name, className = 'size-5' }: { name: keyof typeof paths; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>{paths[name]}</svg>
}

function Spark({ small = false }: { small?: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 48 48" className={small ? 'size-[21px]' : 'size-[50px]'}>
    <path fill={small ? 'white' : '#4285F4'} d="M21 5c2.4 10.1 6.9 14.6 17 17-10.1 2.4-14.6 6.9-17 17C18.6 28.9 14.1 24.4 4 22 14.1 19.6 18.6 15.1 21 5Z"/>
    <path fill={small ? 'white' : '#EA4335'} d="M38 3c.8 3.8 2.2 5.2 6 6-3.8.8-5.2 2.2-6 6-.8-3.8-2.2-5.2-6-6 3.8-.8 5.2-2.2 6-6Z"/>
    <path fill={small ? 'white' : '#34A853'} d="M39 28c1 4.5 2.5 6 7 7-4.5 1-6 2.5-7 7-1-4.5-2.5-6-7-7 4.5-1 6-2.5 7-7Z"/>
    <circle cx="10" cy="37" r="2.8" fill={small ? 'white' : '#FBBC05'}/>
  </svg>
}

const backgroundCharts = [
  { kind: 'line', accent: '#4285F4', position: '-left-5 top-7 -rotate-12 lg:left-[11%] lg:top-[7%]' },
  { kind: 'bars', accent: '#34A853', position: '-right-7 bottom-5 rotate-12 lg:right-[8%] lg:bottom-[7%]' },
  { kind: 'donut', accent: '#FBBC05', position: 'hidden -rotate-6 lg:block lg:left-[15%] lg:bottom-[8%]' },
] as const

function BusinessBackdrop() {
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_7%_60%,#4285f412,transparent_44%),radial-gradient(ellipse_at_93%_32%,#4285f417,transparent_40%),radial-gradient(ellipse_at_92%_85%,#34a8530e,transparent_38%)]"/>
    <svg viewBox="0 0 1440 760" preserveAspectRatio="xMidYMid slice" className="absolute top-0 left-1/2 hidden h-full w-full min-w-[1180px] -translate-x-1/2 lg:block">
      <defs>
        <linearGradient id="chart-wash" x2="0" y2="1"><stop stopColor="#4285F4" stopOpacity=".48"/><stop offset="1" stopColor="#4285F4" stopOpacity="0"/></linearGradient>
        <filter id="soften"><feGaussianBlur stdDeviation=".65"/></filter>
      </defs>
      <g filter="url(#soften)">
        <g opacity=".12" transform="translate(35 390) rotate(-9 115 68)">
          <rect width="235" height="145" rx="20" fill="white" stroke="#4285F4" strokeWidth="1.5"/>
          <path d="M21 103h193M21 76h193M21 49h193" stroke="#4285F4" strokeDasharray="3 5"/>
          <path d="M21 107 57 87 84 94 119 63 155 68 186 42 214 28v92H21Z" fill="url(#chart-wash)"/>
          <path d="m21 107 36-20 27 7 35-31 36 5 31-26 28-14" stroke="#4285F4" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
          <path d="M23 25h49m-49 9h29" stroke="#4285F4" strokeWidth="3" strokeLinecap="round"/>
        </g>
        <g opacity=".10" transform="translate(121 224) rotate(-9 68 33)">
          <rect width="137" height="72" rx="15" fill="white" stroke="#34A853" strokeWidth="1.5"/>
          <circle cx="25" cy="29" r="11" fill="#34A853"/>
          <path d="m20 31 4-5 3 2 4-5" stroke="white" strokeWidth="1.7" fill="none"/>
          <path d="M45 22h54m-54 27h36" stroke="#34A853" strokeWidth="3" strokeLinecap="round"/>
          <text x="45" y="42" fill="#276a38" fontSize="15" fontWeight="700">+12.8%</text>
        </g>
        <g opacity=".12" transform="translate(1190 232) rotate(10 102 77)">
          <rect width="206" height="151" rx="19" fill="white" stroke="#4285F4" strokeWidth="1.5"/>
          <path d="M19 117h166M19 86h166M19 55h166" stroke="#4285F4" strokeDasharray="3 5"/>
          <rect x="26" y="83" width="17" height="34" rx="4" fill="#4285F4"/>
          <rect x="54" y="70" width="17" height="47" rx="4" fill="#34A853"/>
          <rect x="82" y="79" width="17" height="38" rx="4" fill="#FBBC05"/>
          <rect x="110" y="52" width="17" height="65" rx="4" fill="#4285F4"/>
          <rect x="138" y="60" width="17" height="57" rx="4" fill="#EA4335"/>
          <rect x="166" y="43" width="17" height="74" rx="4" fill="#4285F4"/>
          <path d="M22 27h63m-63 10h36" stroke="#4285F4" strokeWidth="3" strokeLinecap="round"/>
        </g>
        <g opacity=".11" transform="translate(1194 462) rotate(8 78 40)">
          <rect width="156" height="82" rx="16" fill="white" stroke="#4285F4" strokeWidth="1.5"/>
          <circle cx="33" cy="40" r="17" stroke="#4285F4" strokeWidth="5" fill="none"/>
          <path d="M33 23a17 17 0 0 1 16 22" fill="none" stroke="#FBBC05" strokeWidth="5"/>
          <path d="M65 27h58m-58 27h40" stroke="#4285F4" strokeWidth="3" strokeLinecap="round"/>
          <text x="65" y="47" fill="#2259af" fontSize="15" fontWeight="700">₹48,250</text>
        </g>
        <g opacity=".11" fill="none" strokeWidth="2">
          <circle cx="94" cy="162" r="9" stroke="#4285F4"/><circle cx="1143" cy="174" r="8" stroke="#FBBC05"/>
          <circle cx="1156" cy="609" r="7" stroke="#4285F4"/><circle cx="312" cy="577" r="5" stroke="#34A853"/>
          <path d="M280 335v15m-7.5-7.5H288" stroke="#FBBC05"/><path d="M1343 600v15m-7.5-7.5h15" stroke="#34A853"/>
          <rect x="218" y="601" width="13" height="13" rx="3" transform="rotate(25 224 607)" stroke="#EA4335"/>
          <rect x="1326" y="165" width="11" height="11" rx="2" transform="rotate(25 1332 171)" stroke="#4285F4"/>
        </g>
      </g>
    </svg>
    {backgroundCharts.map(({ kind, accent, position }) => (
      <svg key={kind} viewBox="0 0 170 88" className={`absolute w-[118px] text-[#e4edfc] opacity-[.12] blur-[.45px] lg:w-[150px] dark:text-[#385781] ${position}`}>
        <rect x="1" y="1" width="168" height="86" rx="16" fill="currentColor" stroke={accent} strokeWidth="2"/>
        <path d="M15 17h41m-41 7h24" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round"/>
        {kind === 'line' && <>
          <path d="M15 46h140M15 63h140" stroke={accent} strokeDasharray="3 4"/>
          <path d="m17 66 23-18 22 10 24-21 25 9 19-9 21-15" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
          <circle cx="151" cy="22" r="4" fill="#EA4335"/>
        </>}
        {kind === 'bars' && [20, 33, 28, 45, 39, 52].map((height, index) => (
          <rect key={index} x={18 + index * 23} y={72 - height} width="12" height={height} rx="3" fill={['#4285F4', accent, '#FBBC05'][index % 3]}/>
        ))}
        {kind === 'donut' && <>
          <circle cx="42" cy="54" r="18" fill="none" stroke="#4285F4" strokeWidth="7"/>
          <path d="M42 36a18 18 0 0 1 17 24" fill="none" stroke={accent} strokeWidth="7"/>
          <path d="M78 43h59M78 55h38M78 67h51" stroke="#34A853" strokeWidth="3" strokeLinecap="round"/>
        </>}
      </svg>
    ))}
  </div>
}

const languages = [
  { id: 'hi', label: 'हिन्दी' },
  { id: 'en', label: 'English' },
] as const

type Language = typeof languages[number]['id']
const themes = ['light', 'dark'] as const
type Theme = typeof themes[number]

const copy = {
  hi: {
    heading: 'आज क्या बिक्री हो रही है?', subtitle: 'आज के व्यापार की जानकारी बताइए।',
    badge: 'AI बिज़नेस सर्च', placeholder: 'आज क्या जानना चाहते हैं?', listening: 'सुन रहा हूँ...',
    language: 'भाषा', profile: 'प्रोफ़ाइल', start: 'माइक्रोफ़ोन चालू करें', stop: 'माइक्रोफ़ोन बंद करें',
    search: 'खोजें', result: 'खोज परिणाम', demo: 'डेमो जवाब', dismiss: 'जवाब बंद करें',
    footer: 'आपका AI व्यापार सहायक', close: 'बंद करें',
    settings: 'सेटिंग्स', appearance: 'थीम', light: 'लाइट', dark: 'डार्क',
    guest: 'आप अतिथि के रूप में यह डेमो इस्तेमाल कर रहे हैं। आपकी खोजें सेव नहीं होतीं।',
    unsupported: 'वॉइस इनपुट इस ब्राउज़र में उपलब्ध नहीं है। आप अपना सवाल टाइप कर सकते हैं।',
    permission: 'माइक्रोफ़ोन की अनुमति दें या अपना सवाल टाइप करें।',
    noSpeech: 'आवाज़ नहीं मिल सकी। फिर कोशिश करें या अपना सवाल टाइप करें।',
    failed: 'माइक्रोफ़ोन शुरू नहीं हो सका। आप अपना सवाल टाइप कर सकते हैं।',
    fallback: 'इस डेमो में लाइव व्यापार डेटा या AI जवाब उपलब्ध नहीं हैं। उदाहरण के लिए “आज की बिक्री” खोजें।',
  },
  en: {
    heading: "What's selling today?", subtitle: "Get insights about today's business.",
    badge: 'AI BUSINESS SEARCH', placeholder: 'What would you like to know today?', listening: 'Listening...',
    language: 'Language', profile: 'Profile', start: 'Start microphone', stop: 'Stop microphone',
    search: 'Search', result: 'Search result', demo: 'Demo answer', dismiss: 'Dismiss answer',
    footer: 'Your AI business assistant', close: 'Close',
    settings: 'Settings', appearance: 'Theme', light: 'Light', dark: 'Dark',
    guest: 'You’re using this demo as a guest. Your searches are not saved.',
    unsupported: 'Voice input is not available in this browser. You can type your question instead.',
    permission: 'Allow microphone access or type your question.',
    noSpeech: 'No speech was picked up. Try again or type your question.',
    failed: 'The microphone could not start. You can type your question instead.',
    fallback: 'This demo doesn’t have live business data or AI answers. Search for “Today’s Sales” to see an example.',
  },
}

const suggestions = [
  { icon: 'sales', color: 'bg-[#eaf2ff] text-[#225cc4]', hi: { title: 'आज की बिक्री', answer: 'कुल बिक्री, ऑर्डर की संख्या और प्रति ऑर्डर औसत बिक्री की तुलना पिछले कारोबारी दिन से करें।' }, en: { title: "Today's Sales", answer: 'Compare total sales, order count, and average order value with the previous business day.' } },
  { icon: 'trend', color: 'bg-[#e7f5ec] text-[#20723d]', hi: { title: 'बाजार के ट्रेंड', answer: 'बाजार के रुझान समझने के लिए ग्राहकों की पूछताछ, बिक्री में बदलाव और प्रतिस्पर्धियों की पेशकश देखें।' }, en: { title: 'Market Trends', answer: 'Look at what customers are asking for, which products are gaining sales, and what competitors are offering.' } },
  { icon: 'news', color: 'bg-[#fff5db] text-[#855602]', hi: { title: 'व्यापार की खबरें', answer: 'इस डेमो में लाइव खबरें उपलब्ध नहीं हैं। अपने क्षेत्र में कीमतों, नीतियों और आपूर्ति में बदलाव पर नज़र रखें।' }, en: { title: 'Business News', answer: 'Live news isn’t available in this demo. Look for changes in prices, policy, and supply in your sector.' } },
  { icon: 'profit', color: 'bg-[#fcece9] text-[#b33c30]', hi: { title: 'मुनाफे का विश्लेषण', answer: 'शुद्ध मुनाफा निकालने के लिए कुल बिक्री में से माल की लागत, संचालन खर्च और कर घटाएँ।' }, en: { title: 'Profit Analysis', answer: 'To calculate net profit, subtract the cost of goods, operating expenses, and taxes from total sales.' } },
] as const

function matchSuggestion(question: string) {
  const normalized = question.toLowerCase().replace(/’/g, "'")
  return suggestions.find((item) => languages.some(({ id }) => item[id].title.toLowerCase() === normalized))
}

function PreferenceGroup({ label, children }: { label: string; children: ReactNode }) {
  return <fieldset>
    <legend className="mb-2 text-sm font-semibold">{label}</legend>
    <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[#dce7f8] bg-[#f3f7ff] p-1 dark:border-slate-600 dark:bg-[#101827]">{children}</div>
  </fieldset>
}

function PreferenceButton({ active, onClick, lang, font = '', children }: {
  active: boolean; onClick: () => void; lang?: Language; font?: string; children: ReactNode
}) {
  return <button type="button" lang={lang} aria-pressed={active} onClick={onClick} className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold ${font} ${active ? 'bg-white text-[#245bb7] shadow-sm ring-1 ring-inset ring-blue-200 dark:bg-blue-950 dark:text-blue-200 dark:ring-blue-400/60' : 'text-[#536178] hover:bg-white dark:text-slate-200 dark:hover:bg-slate-700'}`}>{children}</button>
}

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

export default function App() {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState('')
  const [language, setLanguage] = useState<Language>('hi')
  const [listening, setListening] = useState(false)
  const [voiceNote, setVoiceNote] = useState('')
  const [theme, setTheme] = useState<Theme>('light')
  const [panel, setPanel] = useState<'profile' | 'settings'>('settings')
  const capture = useRef<VoiceCapture | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const text = copy[language]
  const matchedResult = matchSuggestion(result)?.[language]

  function openPanel(next: typeof panel) {
    setPanel(next)
    dialog.current?.showModal()
  }

  useEffect(() => () => capture.current?.abort(), [])
  useEffect(() => {
    document.documentElement.lang = language
    document.title = `Vyapar AI — ${copy[language].footer}`
  }, [language])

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
    setQuery((current) => matchSuggestion(current)?.[next].title ?? current)
    setLanguage(next)
  }

  function toggleVoice() {
    if (listening) return stopVoice()
    setVoiceNote('')
    setListening(true)
    const browser = window as Window & { SpeechRecognition?: new () => VoiceCapture; webkitSpeechRecognition?: new () => VoiceCapture }
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Recognition) {
      setVoiceNote(text.unsupported)
      return
    }
    const speech = new Recognition()
    speech.lang = language === 'hi' ? 'hi-IN' : 'en-IN'
    speech.interimResults = true
    speech.onresult = ({ results }) => {
      if (capture.current === speech) setQuery(Array.from(results, (item) => item[0].transcript).join(' '))
    }
    speech.onend = () => {
      if (capture.current !== speech) return
      capture.current = null
      setListening(false)
    }
    speech.onerror = ({ error }) => {
      if (capture.current !== speech) return
      setListening(false)
      if (error !== 'aborted') setVoiceNote(error === 'not-allowed' ? text.permission : text.noSpeech)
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

  function search(question: string) {
    const value = question.trim()
    if (!value) {
      input.current?.focus()
      return
    }
    stopVoice()
    setQuery(value)
    setResult(value)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    search(query)
  }

  function reset() {
    stopVoice()
    setQuery('')
    setResult('')
  }

  return (
    <div data-theme={theme} className={`flex min-h-dvh flex-col bg-white text-[#182236] dark:bg-[#101827] dark:text-slate-100 dark:scheme-dark ${language === 'hi' ? 'font-hindi' : 'font-sans'}`}>
      <header className="z-10 flex min-h-[74px] flex-wrap items-center justify-between gap-2 border-b border-[#e9edf4] bg-white px-3 py-2 sm:px-10 lg:px-12 dark:border-slate-700 dark:bg-[#121c2e]">
        <button type="button" onClick={reset} lang="en" aria-label="Vyapar AI home" className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl font-sans">
          <span className="grid size-[35px] place-items-center rounded-[11px] bg-[#eaf2ff] shadow-[0_3px_8px_#4285f42b]">
            <svg aria-hidden="true" viewBox="0 0 32 32" className="size-7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 13h20v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z" fill="#fff5dc" stroke="#254066" strokeWidth="1.5"/>
              <rect x="9" y="17" width="7" height="5" rx="1" fill="#a9d6ff" stroke="#254066" strokeWidth="1.3"/>
              <path d="M19 27v-8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v8" fill="#4285F4" stroke="#254066" strokeWidth="1.3"/>
              <path d="M7.5 6h17l3.5 6v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0v-1z" fill="#fff5dc"/>
              <path d="M7.5 6H12l-2 6v1a3 3 0 0 1-6 0v-1zM16 6h4l2 6v1a3 3 0 0 1-6 0z" fill="#EA4335"/>
              <path d="M7.5 6h17l3.5 6v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0v-1zM5 27h22" fill="none" stroke="#254066" strokeWidth="1.5"/>
            </svg>
          </span>
          <span className="text-[19px] font-bold tracking-[-0.055em]">Sells <span className="text-[#2763cc] dark:text-blue-300">Analyzer</span></span>
        </button>
        <div className="flex items-center gap-2 sm:gap-4">
          <button type="button" onClick={() => openPanel('settings')} aria-label={text.settings} aria-haspopup="dialog" className="grid size-11 cursor-pointer place-items-center rounded-full border border-[#dbe8ff] text-[#536178] hover:bg-[#edf4ff] dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"><Icon name="settings"/></button>
          <button type="button" onClick={() => openPanel('profile')} aria-label={text.profile} aria-haspopup="dialog" className="grid size-11 cursor-pointer place-items-center rounded-full border border-[#dbe8ff] bg-[#e8f1ff] font-sans text-[15px] font-semibold text-[#285ab3] hover:bg-[#dbeaff] dark:border-blue-400/40 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900"><span lang="en">A</span></button>
        </div>
      </header>

      <main className="relative isolate flex flex-1 flex-col items-center px-4 pb-14 pt-14 sm:px-8 sm:pb-[76px] sm:pt-[clamp(76px,12vh,114px)]">
        <BusinessBackdrop />
        <div className="relative z-[1] flex w-full max-w-[788px] flex-col items-center">
          <div className="grid size-[72px] place-items-center rounded-[22px] border border-[#e8eef9] bg-white shadow-[0_6px_24px_#3970ca16,0_2px_4px_#3b61a408] sm:size-[80px] sm:rounded-[24px]">
            <svg aria-hidden="true" viewBox="0 0 32 32" className="size-[50px]" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 13h20v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z" fill="#fff5dc" stroke="#254066" strokeWidth="1.5"/>
              <rect x="9" y="17" width="7" height="5" rx="1" fill="#a9d6ff" stroke="#254066" strokeWidth="1.3"/>
              <path d="M19 27v-8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v8" fill="#4285F4" stroke="#254066" strokeWidth="1.3"/>
              <path d="M7.5 6h17l3.5 6v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0v-1z" fill="#fff5dc"/>
              <path d="M7.5 6H12l-2 6v1a3 3 0 0 1-6 0v-1zM16 6h4l2 6v1a3 3 0 0 1-6 0z" fill="#EA4335"/>
              <path d="M7.5 6h17l3.5 6v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0v-1zM5 27h22" fill="none" stroke="#254066" strokeWidth="1.5"/>
            </svg>
          </div>
          <div className="mt-[22px] inline-flex items-center gap-2 rounded-full border border-[#dfeaff] bg-[#edf4ff] px-3.5 py-1 text-sm font-semibold text-[#285cb5] dark:border-blue-400/40 dark:bg-blue-950 dark:text-blue-200"><span className="size-1.5 rounded-full bg-[#4285F4]"/>{text.badge}</div>
          <h1 className="mt-5 text-center text-[clamp(29px,7.4vw,54px)] leading-[1.28] font-bold tracking-[-0.045em] sm:mt-[22px]">{text.heading}</h1>
          <p className="mt-2 text-center text-base leading-7 text-[#57647a] sm:text-lg dark:text-slate-300">{text.subtitle}</p>

          <div className="mt-7 w-full max-w-[730px] sm:mt-8">
            <form onSubmit={submit} role="search" className="flex min-h-[66px] w-full items-center gap-2 rounded-[22px] border border-[#dce4f0] bg-white py-2 pr-2 pl-3.5 shadow-[0_8px_25px_#294a8110,0_2px_6px_#294a810a] transition-colors hover:border-[#4285F4] focus-within:border-[#4285F4] sm:min-h-[74px] sm:gap-3.5 sm:rounded-[25px] sm:pr-3 sm:pl-5 dark:border-slate-600 dark:bg-[#19263b] dark:hover:border-blue-300 dark:focus-within:border-blue-300">
              <Icon name="search" className="size-[22px] shrink-0 text-[#5e7190] sm:size-6 dark:text-slate-300"/>
              <input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} onFocus={() => { if (listening) stopVoice() }} aria-label={text.placeholder} placeholder={listening ? text.listening : text.placeholder} className={`min-h-11 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-[#5e6e86] focus-visible:outline-hidden sm:text-[17px] dark:placeholder:text-slate-300 ${language === 'hi' ? 'pt-1' : ''}`}/>
              <button type="button" aria-label={listening ? text.stop : text.start} aria-pressed={listening} onClick={toggleVoice} className={`relative isolate grid size-11 shrink-0 cursor-pointer place-items-center rounded-full ${listening ? 'bg-[#e2eeff] text-[#205cc2] dark:bg-blue-900 dark:text-blue-200' : 'text-[#50637f] hover:bg-[#edf4ff] hover:text-[#205cc2] dark:text-slate-200 dark:hover:bg-slate-700'}`}>
                {listening && <span className="absolute inset-1 -z-10 animate-ping rounded-full bg-[#4285F4]/25 motion-reduce:animate-none"/>}
                <Icon name={listening ? 'stop' : 'mic'} className="size-[21px]"/>
              </button>
              <span aria-hidden="true" className="hidden h-6 w-px bg-[#e7ebf2] sm:block dark:bg-slate-600"/>
              <button type="submit" aria-label={text.search} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-[14px] bg-[#2864ce] text-white shadow-[0_3px_8px_#2864ce36] hover:bg-[#204fa6] sm:size-12"><Icon name="send" className="size-[22px]"/></button>
            </form>
            <div aria-live="polite">
              {listening && <p className="mt-3 flex items-center justify-center gap-2 text-sm font-semibold text-[#245bb7] dark:text-blue-200"><span className="size-2 animate-pulse rounded-full bg-[#4285F4]"/>{text.listening}</p>}
              {voiceNote && <p className="mt-2 text-center text-sm text-[#57647a] dark:text-slate-300">{voiceNote}</p>}
            </div>
          </div>

          {result && <section aria-label={text.result} aria-live="polite" className="relative mt-5 w-full max-w-[730px] rounded-[20px] border border-[#dce7f8] bg-white p-5 pr-14 shadow-sm dark:border-slate-600 dark:bg-[#19263b]">
            <span className="text-sm font-semibold text-[#285cb5] dark:text-blue-200">{text.demo}</span>
            <h2 className="mt-2 text-lg font-bold wrap-anywhere">{matchedResult?.title ?? result}</h2>
            <p className="mt-1 text-[15px] leading-7 text-[#536178] dark:text-slate-300">{matchedResult?.answer ?? text.fallback}</p>
            <button type="button" aria-label={text.dismiss} onClick={() => { setResult(''); input.current?.focus() }} className="absolute top-2 right-2 grid size-11 cursor-pointer place-items-center rounded-full text-[#536178] hover:bg-[#edf4ff] dark:text-slate-200 dark:hover:bg-slate-700"><Icon name="close"/></button>
          </section>}

        </div>
      </main>

      <footer className="flex min-h-[65px] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[#e9edf4] bg-white/75 px-4 py-3 text-sm text-[#536178] sm:px-10 lg:px-12 dark:border-slate-700 dark:bg-[#121c2e] dark:text-slate-300">
        <div className="flex items-center gap-2"><span className="mb-0.5 size-[7px] shrink-0 rounded-full bg-[#34A853]"/>{text.footer}</div>
        <div className="flex items-center gap-2"><Icon name="globe" className="mb-0.5 size-[17px]"/>{languages.find(({ id }) => id === language)?.label}</div>
      </footer>

      <dialog ref={dialog} aria-labelledby="panel-title" className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-[420px] rounded-3xl border border-[#e5eaf3] bg-white p-6 text-[#182236] shadow-xl backdrop:bg-[#172339]/45 dark:border-slate-600 dark:bg-[#19263b] dark:text-slate-100 dark:backdrop:bg-black/60">
        <div className="flex items-center justify-between gap-4">
          <h2 id="panel-title" className="text-xl font-bold">{text[panel]}</h2>
          <button type="button" aria-label={text.close} autoFocus onClick={() => dialog.current?.close()} className="grid size-11 cursor-pointer place-items-center rounded-full text-[#536178] hover:bg-[#edf4ff] dark:text-slate-200 dark:hover:bg-slate-700"><Icon name="close"/></button>
        </div>
        {panel === 'profile' ? <p className="mt-3 text-[15px] leading-7 text-[#536178] dark:text-slate-300">{text.guest}</p> : (
          <div className="mt-4 grid gap-5">
            <PreferenceGroup label={text.language}>
              {languages.map(({ id, label }) => <PreferenceButton key={id} active={language === id} onClick={() => switchLanguage(id)} lang={id} font={id === 'hi' ? 'font-hindi' : 'font-sans'}>{label}</PreferenceButton>)}
            </PreferenceGroup>
            <PreferenceGroup label={text.appearance}>
              {themes.map((id) => <PreferenceButton key={id} active={theme === id} onClick={() => setTheme(id)}><Icon name={id} className="size-[17px]"/>{text[id]}</PreferenceButton>)}
            </PreferenceGroup>
          </div>
        )}
      </dialog>
    </div>
  )
}
