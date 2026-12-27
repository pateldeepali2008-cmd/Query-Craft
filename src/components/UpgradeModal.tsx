import { useEffect, useId, useRef, useState } from 'react'
import type { AuthUser } from '@/lib/firebaseAuth'
import {
  loadRazorpayCheckoutScript,
  openRazorpayCheckout,
} from '@/lib/razorpayCheckout'
import { createBillingCheckoutOrder } from '@/services/queryApi'
import type { Language, UsageQuotaStatus } from '@/types/query'

interface UpgradeModalProps {
  open: boolean
  language: Language
  usage: UsageQuotaStatus | null
  user: AuthUser | null
  onClose: () => void
  onReopenAfterCheckout?: () => void
  onPaymentSuccess?: () => void | Promise<void>
  onRequireAuth?: () => void
}

const upgradeCopy = {
  hi: {
    title: 'QURA AI प्लान और अपग्रेड',
    subtitle: 'अपने वर्कफ़्लो के अनुसार सही एनालिटिक्स टियर चुनें।',
    close: 'बंद करें',
    currentPlan: 'वर्तमान प्लान',
    recommended: 'सबसे लोकप्रिय',
    comingSoon: 'जल्द आ रहा है',
    locked: 'लॉक्ड',
    freeName: 'Free Starter',
    freePrice: '₹0',
    freeCycle: '/ माह',
    freeDesc: 'व्यक्तिगत CSV और Excel स्प्रेडशीट एनालिटिक्स के लिए।',
    freeFeatures: [
      '15 प्रश्न / दिन',
      'अधिकतम 2 CSV / Excel फ़ाइलें प्रति दिन',
      'अलग SQLite वर्कस्पेस + रीड-ओनली SQL सुरक्षा',
      'चार्ट (Bar/Line/Pie) और CSV/PDF रिपोर्ट निर्यात',
    ],
    proName: 'Business Pro',
    proPrice: '₹1,999',
    proCycle: '/ माह',
    proDesc: 'बढ़ते बिज़नेस, बड़ी स्प्रेडशीट्स और रोज़ाना रिपोर्टिंग के लिए।',
    proFeatures: [
      '5,000 प्रश्न / माह',
      'असीमित CSV / Excel फ़ाइल अपलोड',
      'मल्टी-फ़ाइल SQL एनालिटिक्स और क्लाउड चैट इतिहास',
      'प्राथमिकता QURA AI प्रोसेसिंग और एक्सपोर्ट',
    ],
    payRazorpay: 'Razorpay से अपग्रेड करें (₹1,999/माह)',
    payRazorpayBusy: 'चेकआउट खुल रहा है...',
    payRazorpayActive: 'Business Pro सक्रिय है',
    signInFirst: 'Razorpay चेकआउट के लिए पहले Firebase से साइन इन करें।',
    signInCta: 'साइन इन करें',
    paymentSuccessMsg: 'भुगतान प्राप्त हुआ! आपकी Business Pro योजना सक्रिय की जा रही है...',
    checkoutCancelled: 'Razorpay भुगतान रद्द किया गया। आप कभी भी पुनः प्रयास कर सकते हैं।',
    entName: 'Entrepreneur Pro',
    entPrice: '₹3,999',
    entCycle: '/ माह',
    entDesc: 'फ़ुल-ऑटोमेटेड टीम एनालिटिक्स और लाइव डेटाबेस सिंक।',
    entLockedLiveDb: 'लाइव MySQL / Postgres DB कनेक्शन',
    entLockedWhatsapp: 'सुबह 9 बजे दैनिक WhatsApp सारांश',
    entComingSoonFeatures: [
      'Business Pro की सभी सुविधाएँ शामिल',
      'टीम रोल्स और शेड्यूल्ड रिपोर्ट्स',
    ],
    whatsappEarly: 'WhatsApp पर अर्ली एक्सेस पूछें',
    accountLabel: 'खाता:',
  },
  en: {
    title: 'QURA AI Plans & Upgrade',
    subtitle: 'Scale from free spreadsheet insights to high-volume Business Pro analytics.',
    close: 'Close',
    currentPlan: 'Current Plan',
    recommended: 'Recommended',
    comingSoon: 'Coming Soon',
    locked: 'Locked',
    freeName: 'Free Starter',
    freePrice: '₹0',
    freeCycle: '/ mo',
    freeDesc: 'Great for quick CSV/Excel workspace analytics across your spreadsheets.',
    freeFeatures: [
      '15 prompts / day',
      'Max 2 CSV / Excel files / day',
      'Isolated read-only SQLite + SQL guardrail',
      'Interactive charts + CSV & PDF report export',
    ],
    proName: 'Business Pro',
    proPrice: '₹1,999',
    proCycle: '/ mo',
    proDesc: 'Built for teams running daily high-volume spreadsheet & revenue analytics.',
    proFeatures: [
      '5,000 prompts / month',
      'Unlimited CSV / Excel uploads / month',
      'Multi-table workspace SQL & history sync',
      'Priority QURA AI execution & report exports',
    ],
    payRazorpay: 'Upgrade with Razorpay (₹1,999/mo)',
    payRazorpayBusy: 'Opening Razorpay Checkout...',
    payRazorpayActive: 'Business Pro Active',
    signInFirst: 'Sign in with Firebase first to link Business Pro to your account.',
    signInCta: 'Sign in to upgrade',
    paymentSuccessMsg: 'Payment received! Activating Business Pro on your account...',
    checkoutCancelled: 'Checkout was cancelled. You can retry anytime.',
    entName: 'Entrepreneur Pro',
    entPrice: '₹3,999',
    entCycle: '/ mo',
    entDesc: 'Automated live database connections and daily executive WhatsApp briefings.',
    entLockedLiveDb: 'Live DB Connections (MySQL / Postgres)',
    entLockedWhatsapp: '9 AM Daily WhatsApp Digest',
    entComingSoonFeatures: [
      'Everything in Business Pro included',
      'Scheduled executive KPI alerts',
    ],
    whatsappEarly: 'WhatsApp Inquiry (Early Access)',
    accountLabel: 'Account:',
  },
} as const

function LockBadge({ label, lockedTag }: { label: string; lockedTag: string }) {
  return (
    <li className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-100/80 px-2.5 py-2 text-xs text-slate-600 dark:border-white/[0.08] dark:bg-[#0b111d] dark:text-slate-300">
      <span className="flex items-center gap-1.5 font-medium">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-3.5 shrink-0 text-amber-600 dark:text-amber-300"
        >
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 1 1 8 0v4" />
        </svg>
        <span>{label}</span>
      </span>
      <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber-700 uppercase dark:text-amber-300">
        {lockedTag}
      </span>
    </li>
  )
}

export default function UpgradeModal({
  open,
  language,
  usage,
  user,
  onClose,
  onReopenAfterCheckout,
  onPaymentSuccess,
  onRequireAuth,
}: UpgradeModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closingForCheckoutRef = useRef(false)
  const titleId = useId()
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [billingError, setBillingError] = useState<string | null>(null)
  const [billingNotice, setBillingNotice] = useState<string | null>(null)

  const t = upgradeCopy[language]
  const currentPlan = usage?.plan ?? 'free'
  const isAuthenticatedUser = Boolean(user && user.provider !== 'demo' && user.uid)
  const rawWhatsapp = (import.meta.env.VITE_SUPPORT_WHATSAPP || '919999999999').replace(/\D/g, '')
  const whatsappNumber = rawWhatsapp || '919999999999'

  const accountRef = user?.email || user?.uid || usage?.uid || 'demo-analyst'
  const entInquiryText = encodeURIComponent(
    `Hi QURA AI team! Please notify me when Entrepreneur Pro (₹3,999/mo — Live DB + 9 AM WhatsApp) launches. Account: ${accountRef}.`,
  )
  const whatsappEntUrl = `https://wa.me/${whatsappNumber}?text=${entInquiryText}`

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      closingForCheckoutRef.current = false
      if (!dialog.open) dialog.showModal()
    } else {
      if (dialog.open) dialog.close()
      if (!closingForCheckoutRef.current) {
        setBillingError(null)
        setBillingNotice(null)
        setCheckoutBusy(false)
      }
    }
  }, [open])

  async function handleRazorpayCheckout() {
    setBillingError(null)
    setBillingNotice(null)

    if (!isAuthenticatedUser) {
      if (onRequireAuth) {
        onRequireAuth()
      } else {
        setBillingError(t.signInFirst)
      }
      return
    }

    setCheckoutBusy(true)
    try {
      const [order] = await Promise.all([
        createBillingCheckoutOrder(),
        loadRazorpayCheckoutScript(),
      ])

      // Close top-layer <dialog> right before opening Razorpay so checkout never renders behind it
      closingForCheckoutRef.current = true
      if (dialogRef.current?.open) {
        dialogRef.current.close()
      }
      onClose()

      await openRazorpayCheckout({
        key: order.key_id,
        amount: order.amount,
        currency: order.currency,
        name: 'QURA AI',
        description: 'Business Pro — Monthly (5,000 prompts/mo)',
        order_id: order.order_id,
        prefill: {
          email: user?.email ?? undefined,
          name: user?.displayName ?? undefined,
        },
        theme: { color: '#2864ce' },
        handler: () => {
          closingForCheckoutRef.current = false
          setCheckoutBusy(false)
          setBillingError(null)
          setBillingNotice(t.paymentSuccessMsg)
          onReopenAfterCheckout?.()
          void onPaymentSuccess?.()
        },
        modal: {
          ondismiss: () => {
            closingForCheckoutRef.current = false
            setCheckoutBusy(false)
            setBillingError(t.checkoutCancelled)
            onReopenAfterCheckout?.()
          },
        },
      })
    } catch (err) {
      const wasHiddenForCheckout = closingForCheckoutRef.current
      closingForCheckoutRef.current = false
      setCheckoutBusy(false)
      const message =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Unable to start Razorpay checkout.'
      setBillingError(message)
      if (wasHiddenForCheckout) {
        onReopenAfterCheckout?.()
      }
    }
  }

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
      className="qura-modal-dialog qura-thin-scroll fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[940px] overflow-y-auto rounded-3xl border border-slate-200/80 bg-white/95 p-0 text-[#182236] shadow-[0_24px_60px_rgba(15,23,42,0.22)] backdrop-blur-xl backdrop:bg-slate-950/55 dark:border-white/[0.09] dark:bg-[#131822]/95 dark:text-slate-100 dark:shadow-[0_24px_64px_rgba(0,0,0,0.65)] dark:backdrop:bg-black/70"
    >
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-cyan-400/80 via-blue-500/80 to-indigo-400/70"
      />

      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-xl font-bold tracking-tight">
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

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Tier 1: Free Starter */}
          <article className="flex flex-col rounded-2xl border border-slate-200/90 bg-slate-50/75 p-4 dark:border-white/[0.08] dark:bg-[#0b111d]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">{t.freeName}</h3>
              {currentPlan === 'free' && (
                <span className="rounded-full bg-[#e7f5ec] px-2.5 py-0.5 text-[11px] font-bold text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200">
                  {t.currentPlan}
                </span>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-2xl font-extrabold">{t.freePrice}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t.freeCycle}</span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {t.freeDesc}
            </p>
            <ul className="mt-4 grid gap-2 text-xs text-slate-700 dark:text-slate-200">
              {t.freeFeatures.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-0.5 text-emerald-500 dark:text-emerald-400">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </article>

          {/* Tier 2: Business Pro */}
          <article className="flex flex-col rounded-2xl border-2 border-cyan-500/55 bg-white p-4 shadow-sm dark:border-cyan-400/45 dark:bg-[#161f30]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">{t.proName}</h3>
              <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-bold text-[#245bb7] dark:text-cyan-200">
                {currentPlan === 'pro' ? t.currentPlan : t.recommended}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-2xl font-extrabold">{t.proPrice}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t.proCycle}</span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {t.proDesc}
            </p>
            <ul className="mt-4 grid gap-2 text-xs text-slate-700 dark:text-slate-200">
              {t.proFeatures.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-0.5 text-cyan-500 dark:text-cyan-300">✓</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="mt-auto grid gap-2 pt-5">
              {currentPlan === 'pro' ? (
                <div className="inline-flex min-h-10 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-200">
                  {t.payRazorpayActive}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={checkoutBusy}
                  onClick={() => void handleRazorpayCheckout()}
                  className="razorpay-upgrade-btn inline-flex min-h-10 cursor-pointer items-center justify-center rounded-xl bg-gradient-to-r from-[#2864ce] to-cyan-500 px-3 text-xs font-bold text-white shadow-sm disabled:cursor-wait disabled:opacity-65"
                >
                  {checkoutBusy
                    ? t.payRazorpayBusy
                    : isAuthenticatedUser
                      ? t.payRazorpay
                      : t.signInCta}
                </button>
              )}

              {!isAuthenticatedUser && currentPlan !== 'pro' && (
                <p className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                  {t.signInFirst}
                </p>
              )}

              {billingError && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] leading-4 font-medium text-rose-700 dark:text-rose-200"
                >
                  {billingError}
                </p>
              )}

              {billingNotice && (
                <p
                  role="status"
                  className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px] leading-4 font-medium text-emerald-700 dark:text-emerald-200"
                >
                  {billingNotice}
                </p>
              )}
            </div>
          </article>

          {/* Tier 3: Entrepreneur Pro (Coming Soon) */}
          <article className="flex flex-col rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 opacity-95 dark:border-white/[0.08] dark:bg-[#0b111d]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">{t.entName}</h3>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                {t.comingSoon}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-2xl font-extrabold">{t.entPrice}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t.entCycle}</span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
              {t.entDesc}
            </p>

            <ul className="mt-4 grid gap-2">
              <LockBadge label={t.entLockedLiveDb} lockedTag={t.locked} />
              <LockBadge label={t.entLockedWhatsapp} lockedTag={t.locked} />
              {t.entComingSoonFeatures.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2 px-1 text-xs text-slate-600 dark:text-slate-300"
                >
                  <span className="mt-0.5 text-slate-400">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <a
              href={whatsappEntUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-auto inline-flex min-h-9 items-center justify-center rounded-xl border border-slate-200/90 bg-white px-3 pt-0.5 text-xs font-semibold text-[#182236] transition-colors hover:border-amber-400/60 hover:bg-slate-50 dark:border-white/[0.09] dark:bg-[#131822] dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              {t.whatsappEarly}
            </a>
          </article>
        </div>

        <p className="mt-4 text-center text-[11px] text-slate-500 dark:text-slate-400">
          {t.accountLabel}{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#182236] dark:bg-white/[0.07] dark:text-cyan-200">
            {accountRef}
          </code>
        </p>
      </div>
    </dialog>
  )
}
