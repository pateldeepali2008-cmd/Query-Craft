import { useId } from 'react'
import type { ReplyLanguage } from '@/lib/intentRouter'

export const FEEDBACK_REASON_OPTIONS = [
  {
    id: 'Wrong SQL',
    en: 'Wrong SQL',
    hi: 'गलत SQL',
    hinglish: 'Galat SQL',
  },
  {
    id: 'Not helpful',
    en: 'Not helpful',
    hi: 'उपयोगी नहीं',
    hinglish: 'Helpful nahi',
  },
  {
    id: 'Bad tone',
    en: 'Bad tone',
    hi: 'सही लहज़ा नहीं',
    hinglish: 'Tone sahi nahi',
  },
  {
    id: 'Wrong language',
    en: 'Wrong language',
    hi: 'गलत भाषा',
    hinglish: 'Galat language',
  },
] as const

export const feedbackMessages = {
  en: {
    likeThanks: 'Thanks for the feedback!',
    submitThanks: 'Thanks! Your feedback was saved.',
    skipThanks: 'Feedback noted — thanks for letting us know.',
    heading: 'What went wrong?',
    reasonsLegend: 'Feedback reasons',
    detailsLabel: 'Additional details (optional)',
    detailsPlaceholder: 'Tell us more about what went wrong (optional)...',
    submit: 'Submit',
    skip: 'Skip',
    dismiss: 'Close feedback panel',
  },
  hi: {
    likeThanks: 'फ़ीडबैक के लिए धन्यवाद!',
    submitThanks: 'धन्यवाद! आपका फ़ीडबैक सहेज लिया गया है।',
    skipThanks: 'फ़ीडबैक दर्ज हो गया — बताने के लिए धन्यवाद।',
    heading: 'क्या समस्या रही?',
    reasonsLegend: 'फ़ीडबैक के कारण',
    detailsLabel: 'अतिरिक्त विवरण (वैकल्पिक)',
    detailsPlaceholder: 'कृपया समस्या के बारे में थोड़ा और लिखें (वैकल्पिक)...',
    submit: 'सबमिट करें',
    skip: 'छोड़ें',
    dismiss: 'फ़ीडबैक पैनल बंद करें',
  },
  hinglish: {
    likeThanks: 'Feedback ke liye shukriya!',
    submitThanks: 'Shukriya! Aapka feedback save ho gaya hai.',
    skipThanks: 'Feedback note kar liya hai — batane ke liye shukriya.',
    heading: 'Kya problem aayi?',
    reasonsLegend: 'Feedback ke reasons',
    detailsLabel: 'Aur details (optional)',
    detailsPlaceholder: 'Kya galat raha, thoda aur batayein (optional)...',
    submit: 'Submit',
    skip: 'Skip',
    dismiss: 'Feedback panel band karein',
  },
} as const

interface FeedbackPanelProps {
  panelId: string
  isOpen: boolean
  confirmationText?: string
  replyLanguage: ReplyLanguage
  selectedReasons: string[]
  comment: string
  onToggleReason: (reasonId: string) => void
  onCommentChange: (value: string) => void
  onSubmit: () => void
  onSkip: () => void
  onDismissNotice: () => void
}

export default function FeedbackPanel({
  panelId,
  isOpen,
  confirmationText,
  replyLanguage,
  selectedReasons,
  comment,
  onToggleReason,
  onCommentChange,
  onSubmit,
  onSkip,
  onDismissNotice,
}: FeedbackPanelProps) {
  const headingId = useId()
  const inputId = useId()
  const t = feedbackMessages[replyLanguage]

  if (!isOpen && !confirmationText) {
    return null
  }

  if (!isOpen && confirmationText) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="qura-msg-in mt-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200/85 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-200"
      >
        <span className="flex items-center gap-2">
          <span className="grid size-4 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
          <span>{confirmationText}</span>
        </span>
        <button
          type="button"
          onClick={onDismissNotice}
          aria-label={t.dismiss}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors duration-150 hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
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
      </div>
    )
  }

  return (
    <div
      id={panelId}
      className="qura-msg-in mt-2 rounded-2xl border border-slate-200/90 bg-white/95 p-3.5 shadow-xs dark:border-white/[0.09] dark:bg-[#131822]"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
        aria-labelledby={headingId}
        className="grid gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            id={headingId}
            className="text-xs font-semibold text-[#182236] dark:text-slate-100"
          >
            {t.heading}
          </span>
          <button
            type="button"
            onClick={onSkip}
            aria-label={t.dismiss}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 transition-colors duration-150 hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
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
        </div>

        <fieldset className="m-0 border-0 p-0">
          <legend className="sr-only">{t.reasonsLegend}</legend>
          <div className="flex flex-wrap gap-1.5">
            {FEEDBACK_REASON_OPTIONS.map((option) => {
              const selected = selectedReasons.includes(option.id)
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onToggleReason(option.id)}
                  className={`inline-flex min-h-7 cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-[transform,color,background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 ${
                    selected
                      ? 'border-rose-500/45 bg-rose-500/12 text-rose-700 dark:border-rose-400/45 dark:bg-rose-400/15 dark:text-rose-200'
                      : 'border-slate-200/90 bg-slate-50/90 text-slate-600 hover:border-slate-300 hover:bg-slate-100 dark:border-white/[0.08] dark:bg-[#0b0f17] dark:text-slate-300 dark:hover:border-white/20 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {option[replyLanguage]}
                </button>
              )
            })}
          </div>
        </fieldset>

        <div className="grid gap-1.5">
          <label
            htmlFor={inputId}
            className="text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            {t.detailsLabel}
          </label>
          <input
            id={inputId}
            name="feedback_comment"
            type="text"
            maxLength={500}
            enterKeyHint="done"
            value={comment}
            onChange={(event) => onCommentChange(event.target.value)}
            placeholder={t.detailsPlaceholder}
            className="min-h-9 w-full rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs text-[#182236] placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-white/[0.09] dark:bg-[#0b0f17] dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus-visible:outline-cyan-400"
          />
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex min-h-8 cursor-pointer items-center rounded-xl border border-slate-200/90 bg-transparent px-3 text-xs font-semibold text-slate-600 transition-[transform,color,background-color] duration-150 hover:bg-slate-100 hover:text-slate-800 active:scale-95 dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-slate-100"
          >
            {t.skip}
          </button>
          <button
            type="submit"
            className="inline-flex min-h-8 cursor-pointer items-center rounded-xl bg-[#2864ce] px-3.5 text-xs font-semibold text-white shadow-xs transition-[transform,opacity] duration-150 hover:opacity-95 active:scale-95 dark:bg-gradient-to-tr dark:from-[#2864ce] dark:to-cyan-500"
          >
            {t.submit}
          </button>
        </div>
      </form>
    </div>
  )
}
