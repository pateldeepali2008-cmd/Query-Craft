import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  formatAuthError,
  isDemoFallbackEnabled,
  isFirebaseConfigured,
  setDemoFallbackEnabled,
  signInWithDemoSession,
  signInWithEmail,
  signInWithGoogle,
  signOutCurrentUser,
  signUpWithEmail,
  type AuthUser,
} from '@/lib/firebaseAuth'
import type { Language, Theme } from '@/types/query'

interface AuthModalProps {
  open: boolean
  user: AuthUser | null
  language: Language
  theme?: Theme
  onClose: () => void
}

const authCopy = {
  hi: {
    title: 'खाता और साइन इन',
    close: 'बंद करें',
    firebaseReady: 'Firebase Auth सक्रिय',
    firebaseMissing: 'Firebase कुंजियाँ नहीं मिलीं — डेमो फ़ॉलबैक सक्रिय',
    demoToggleLabel: 'डेमो / सेशन फ़ॉलबैक',
    demoToggleHint: 'VITE_FIREBASE_* के बिना सुरक्षित डेमो एक्सेस।',
    signedInAs: 'लॉगिन प्रोफ़ाइल',
    providerDemo: 'डेमो सेशन',
    providerGoogle: 'Google (Firebase)',
    providerEmail: 'ईमेल (Firebase)',
    signOut: 'लॉग आउट करें',
    signInTab: 'साइन इन',
    signUpTab: 'नया खाता',
    emailLabel: 'ईमेल पता',
    emailPlaceholder: 'ईमेल पता (analyst@showroom.com)',
    passwordLabel: 'पासवर्ड',
    passwordPlaceholder: 'पासवर्ड (कम से कम 6 अक्षर)',
    submitSignIn: 'ईमेल से साइन इन करें',
    submitSignUp: 'खाता बनाएँ',
    working: 'प्रतीक्षा करें...',
    or: 'या',
    googleBtn: 'Google से जारी रखें',
    demoBtn: 'डेमो एनालिस्ट के रूप में जारी रखें',
  },
  en: {
    title: 'Account & Sign In',
    close: 'Close',
    firebaseReady: 'Firebase Auth Ready',
    firebaseMissing: 'Firebase keys missing — Demo Fallback active',
    demoToggleLabel: 'Demo / Session Fallback',
    demoToggleHint: 'Instant demo session when VITE_FIREBASE_* keys are unset.',
    signedInAs: 'Signed-in profile',
    providerDemo: 'Demo Session',
    providerGoogle: 'Google (Firebase)',
    providerEmail: 'Email (Firebase)',
    signOut: 'Sign Out',
    signInTab: 'Sign In',
    signUpTab: 'Create Account',
    emailLabel: 'Email address',
    emailPlaceholder: 'Email address',
    passwordLabel: 'Password',
    passwordPlaceholder: 'Password (6+ characters)',
    submitSignIn: 'Sign In with Email',
    submitSignUp: 'Create Account',
    working: 'Working...',
    or: 'or',
    googleBtn: 'Continue with Google',
    demoBtn: 'Continue as Demo Analyst',
  },
} as const

export default function AuthModal({
  open,
  user,
  language,
  theme = 'dark',
  onClose,
}: AuthModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const emailId = useId()
  const passwordId = useId()

  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [demoFallback, setDemoFallback] = useState<boolean>(() => isDemoFallbackEnabled())
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const t = authCopy[language]

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      setClosing(false)
      setDemoFallback(isDemoFallbackEnabled())
      setErrorMsg('')
      if (!dialog.open) {
        dialog.showModal()
      }
      return
    }

    if (!dialog.open) {
      setClosing(false)
      return
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) {
      dialog.close()
      setClosing(false)
      return
    }

    setClosing(true)
    const timer = window.setTimeout(() => {
      if (dialog.open) dialog.close()
      setClosing(false)
    }, 180)
    return () => window.clearTimeout(timer)
  }, [open])

  function handleToggleDemo() {
    if (!isFirebaseConfigured) return
    const next = !demoFallback
    setDemoFallback(next)
    setDemoFallbackEnabled(next)
    setErrorMsg('')
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isFirebaseConfigured || demoFallback) return
    setErrorMsg('')
    setBusy(true)
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password)
      } else {
        await signUpWithEmail(email, password)
      }
      setPassword('')
      onClose()
    } catch (error) {
      setErrorMsg(formatAuthError(error, language))
    } finally {
      setBusy(false)
    }
  }

  async function handleGoogleAuth() {
    if (!isFirebaseConfigured || demoFallback) return
    setErrorMsg('')
    setBusy(true)
    try {
      await signInWithGoogle()
      onClose()
    } catch (error) {
      setErrorMsg(formatAuthError(error, language))
    } finally {
      setBusy(false)
    }
  }

  function handleDemoSignIn() {
    setErrorMsg('')
    signInWithDemoSession()
    setDemoFallback(true)
    onClose()
  }

  async function handleSignOut() {
    setErrorMsg('')
    setBusy(true)
    try {
      await signOutCurrentUser()
    } catch (error) {
      setErrorMsg(formatAuthError(error, language))
    } finally {
      setBusy(false)
    }
  }

  const providerLabel = user
    ? user.provider === 'firebase-google'
      ? t.providerGoogle
      : user.provider === 'firebase-email'
        ? t.providerEmail
        : t.providerDemo
    : ''

  const liveAuthBlocked = !isFirebaseConfigured || demoFallback

  return (
    <dialog
      ref={dialogRef}
      data-closing={closing ? 'true' : 'false'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
      className="qura-modal-dialog qura-thin-scroll fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[420px] overflow-y-auto rounded-3xl border border-slate-200/80 bg-white/95 p-0 text-[#182236] shadow-[0_24px_60px_rgba(15,23,42,0.22)] backdrop-blur-xl backdrop:bg-slate-950/55 dark:border-white/[0.09] dark:bg-[#131822]/90 dark:text-slate-100 dark:shadow-[0_24px_64px_rgba(0,0,0,0.65)] dark:backdrop:bg-black/70"
    >
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-cyan-400/80 via-blue-500/80 to-indigo-400/70"
      />

      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <img
              src={theme === 'dark' ? '/qura-logo-horizontal.png' : '/qura-logo-horizontal-light.png'}
              alt="QURA AI — Talk Data. See Insights."
              width={106}
              height={39}
              className="h-7 w-auto shrink-0 object-contain"
            />
            <h2 id={titleId} className="mt-1.5 text-base font-bold tracking-tight">
              {t.title}
            </h2>
          </div>
          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-slate-500 transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-100 hover:text-slate-800 active:scale-95 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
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

        <div className="mt-2.5 flex items-center">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              isFirebaseConfigured && !demoFallback
                ? 'bg-[#e7f5ec] text-[#20723d] dark:bg-emerald-950/70 dark:text-emerald-200'
                : 'bg-[#fff5db] text-[#855602] dark:bg-amber-950/70 dark:text-amber-200'
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                isFirebaseConfigured && !demoFallback ? 'bg-[#34A853]' : 'bg-[#FBBC05]'
              }`}
            />
            {isFirebaseConfigured && !demoFallback ? t.firebaseReady : t.firebaseMissing}
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/90 px-3 py-2 dark:border-white/[0.07] dark:bg-[#0b111d]/85">
          <div className="min-w-0">
            <p className="text-xs font-semibold">{t.demoToggleLabel}</p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {t.demoToggleHint}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={demoFallback}
            disabled={!isFirebaseConfigured}
            onClick={handleToggleDemo}
            aria-label={t.demoToggleLabel}
            className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
              demoFallback ? 'bg-[#2864ce] dark:bg-cyan-500' : 'bg-slate-300 dark:bg-slate-600'
            } ${!isFirebaseConfigured ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}
          >
            <span
              className={`size-5 rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                demoFallback ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {errorMsg && (
          <p
            role="alert"
            className="mt-2.5 rounded-xl border border-[#f5c2bc] bg-[#fcece9] px-3 py-1.5 text-xs font-medium text-[#b33c30] dark:border-red-500/35 dark:bg-red-950/50 dark:text-red-200"
          >
            {errorMsg}
          </p>
        )}

        {user ? (
          <div className="mt-3 rounded-2xl border border-slate-200/80 bg-slate-50/90 p-3.5 dark:border-white/[0.07] dark:bg-[#0b111d]/85">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              {t.signedInAs}
            </p>
            <p className="mt-1 text-sm font-bold">{user.displayName}</p>
            {user.email && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
            )}
            <span className="mt-2 inline-block rounded-full bg-[#eaf2ff] px-2.5 py-0.5 text-[11px] font-semibold text-[#225cc4] dark:bg-cyan-500/15 dark:text-cyan-200">
              {providerLabel}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleSignOut}
              className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-slate-200/85 bg-white px-4 text-sm font-semibold text-[#182236] transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-100 active:scale-[0.98] disabled:opacity-60 dark:border-white/[0.08] dark:bg-[#131822] dark:text-slate-100 dark:hover:bg-white/[0.07]"
            >
              {busy ? t.working : t.signOut}
            </button>
          </div>
        ) : (
          <div className="mt-3 grid gap-2.5">
            <button
              type="button"
              onClick={handleDemoSignIn}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2864ce] to-cyan-500 px-4 text-sm font-semibold text-white shadow-sm transition-[transform,opacity,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:opacity-95 hover:shadow-md active:scale-[0.98]"
            >
              {t.demoBtn}
            </button>

            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span className="h-px flex-1 bg-slate-200/80 dark:bg-white/[0.08]" />
              <span>{t.or}</span>
              <span className="h-px flex-1 bg-slate-200/80 dark:bg-white/[0.08]" />
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-white/[0.07] dark:bg-[#0b111d]">
              <button
                type="button"
                aria-pressed={mode === 'signin'}
                onClick={() => {
                  setMode('signin')
                  setErrorMsg('')
                }}
                className={`h-8 cursor-pointer rounded-lg text-xs font-semibold transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${
                  mode === 'signin'
                    ? 'bg-white text-[#245bb7] shadow-xs ring-1 ring-inset ring-blue-200 dark:bg-[#1e2636] dark:text-cyan-200 dark:ring-cyan-400/30'
                    : 'text-slate-500 hover:bg-white/70 dark:text-slate-400 dark:hover:bg-white/[0.06]'
                }`}
              >
                {t.signInTab}
              </button>
              <button
                type="button"
                aria-pressed={mode === 'signup'}
                onClick={() => {
                  setMode('signup')
                  setErrorMsg('')
                }}
                className={`h-8 cursor-pointer rounded-lg text-xs font-semibold transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${
                  mode === 'signup'
                    ? 'bg-white text-[#245bb7] shadow-xs ring-1 ring-inset ring-blue-200 dark:bg-[#1e2636] dark:text-cyan-200 dark:ring-cyan-400/30'
                    : 'text-slate-500 hover:bg-white/70 dark:text-slate-400 dark:hover:bg-white/[0.06]'
                }`}
              >
                {t.signUpTab}
              </button>
            </div>

            <form onSubmit={handleEmailSubmit} className="grid gap-2">
              <label htmlFor={emailId} className="sr-only">
                {t.emailLabel}
              </label>
              <input
                id={emailId}
                type="email"
                required
                disabled={liveAuthBlocked || busy}
                autoComplete="email"
                aria-label={t.emailLabel}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.emailPlaceholder}
                className="h-9.5 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm transition-colors duration-150 focus-visible:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-55 dark:border-white/[0.08] dark:bg-[#0b111d] dark:placeholder:text-slate-500"
              />
              <label htmlFor={passwordId} className="sr-only">
                {t.passwordLabel}
              </label>
              <input
                id={passwordId}
                type="password"
                required
                minLength={6}
                disabled={liveAuthBlocked || busy}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                aria-label={t.passwordLabel}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t.passwordPlaceholder}
                className="h-9.5 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm transition-colors duration-150 focus-visible:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-55 dark:border-white/[0.08] dark:bg-[#0b111d] dark:placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={liveAuthBlocked || busy}
                className="flex h-9.5 w-full cursor-pointer items-center justify-center rounded-xl border border-slate-200/85 bg-[#edf4ff] px-4 text-sm font-semibold text-[#225cc4] transition-[transform,color,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-[#e1edff] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 dark:border-cyan-400/25 dark:bg-cyan-500/12 dark:text-cyan-200 dark:hover:bg-cyan-500/20"
              >
                {busy
                  ? t.working
                  : mode === 'signin'
                    ? t.submitSignIn
                    : t.submitSignUp}
              </button>
            </form>

            <button
              type="button"
              disabled={liveAuthBlocked || busy}
              onClick={handleGoogleAuth}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-slate-200/90 bg-white px-4 text-sm font-semibold text-[#182236] transition-[transform,color,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:bg-slate-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 dark:border-white/[0.08] dark:bg-[#0b111d] dark:text-slate-100 dark:hover:border-white/[0.16] dark:hover:bg-white/[0.05]"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              {t.googleBtn}
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}
