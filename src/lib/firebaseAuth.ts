import type { FirebaseApp } from 'firebase/app'
import type { Auth } from 'firebase/auth'
import type { Language } from '@/types/query'

export type AuthProviderKind = 'firebase-email' | 'firebase-google' | 'demo'

export interface AuthUser {
  uid: string
  email: string | null
  displayName: string
  provider: AuthProviderKind
}

interface FirebaseRuntimeConfig {
  apiKey: string
  authDomain: string
  projectId: string
  storageBucket?: string
  messagingSenderId?: string
  appId: string
}

const DEMO_USER_STORAGE_KEY = 'qura_demo_user_v1'
const DEMO_MODE_STORAGE_KEY = 'qura_demo_mode_v1'

const PLACEHOLDER_TOKENS = ['your_', 'replace_', 'example', 'changeme', 'demo-key']

function readEnv(key: keyof ImportMetaEnv): string {
  const raw = import.meta.env[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

function isUsableValue(value: string): boolean {
  if (!value) return false
  const lower = value.toLowerCase()
  return !PLACEHOLDER_TOKENS.some((token) => lower.includes(token))
}

function readFirebaseConfig(): FirebaseRuntimeConfig | null {
  const apiKey = readEnv('VITE_FIREBASE_API_KEY')
  const authDomain = readEnv('VITE_FIREBASE_AUTH_DOMAIN')
  const projectId = readEnv('VITE_FIREBASE_PROJECT_ID')
  const appId = readEnv('VITE_FIREBASE_APP_ID')

  if (
    !isUsableValue(apiKey) ||
    !isUsableValue(authDomain) ||
    !isUsableValue(projectId) ||
    !isUsableValue(appId)
  ) {
    return null
  }

  const storageBucket = readEnv('VITE_FIREBASE_STORAGE_BUCKET')
  const messagingSenderId = readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID')

  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
  }
}

export const isFirebaseConfigured = Boolean(readFirebaseConfig())

let cachedApp: FirebaseApp | null = null
let cachedAuth: Auth | null = null
const authListeners = new Set<(user: AuthUser | null) => void>()

function readStoredDemoMode(): boolean {
  if (!isFirebaseConfigured) return true
  try {
    return window.localStorage.getItem(DEMO_MODE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

let demoModeEnabled = readStoredDemoMode()

export function isDemoFallbackEnabled(): boolean {
  return !isFirebaseConfigured || demoModeEnabled
}

export function setDemoFallbackEnabled(enabled: boolean): void {
  demoModeEnabled = isFirebaseConfigured ? enabled : true
  try {
    window.localStorage.setItem(DEMO_MODE_STORAGE_KEY, String(demoModeEnabled))
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
  if (demoModeEnabled) {
    notifyListeners(readStoredDemoUser())
  }
}

function readStoredDemoUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(DEMO_USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthUser>
    if (typeof parsed.uid === 'string' && typeof parsed.displayName === 'string') {
      return {
        uid: parsed.uid,
        email: typeof parsed.email === 'string' ? parsed.email : null,
        displayName: parsed.displayName,
        provider: 'demo',
      }
    }
  } catch {
    return null
  }
  return null
}

function saveStoredDemoUser(user: AuthUser | null): void {
  try {
    if (!user) {
      window.localStorage.removeItem(DEMO_USER_STORAGE_KEY)
    } else {
      window.localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(user))
    }
  } catch {
    // Ignore storage restrictions.
  }
}

function notifyListeners(user: AuthUser | null): void {
  for (const listener of authListeners) {
    listener(user)
  }
}

export async function getFirebaseApp(): Promise<FirebaseApp> {
  if (cachedApp) return cachedApp
  const config = readFirebaseConfig()
  if (!config) {
    throw new Error('Firebase environment variables are not configured.')
  }

  const { getApp, getApps, initializeApp } = await import('firebase/app')
  cachedApp = getApps().length > 0 ? getApp() : initializeApp(config)
  return cachedApp
}

async function getFirebaseAuthInstance(): Promise<Auth> {
  if (cachedAuth) return cachedAuth
  const [app, { getAuth }] = await Promise.all([
    getFirebaseApp(),
    import('firebase/auth'),
  ])

  cachedAuth = getAuth(app)
  return cachedAuth
}

export function formatAuthError(error: unknown, language: Language): string {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : ''

  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return language === 'hi'
      ? 'ईमेल या पासवर्ड गलत है।'
      : 'Invalid email or password.'
  }
  if (code === 'auth/user-not-found') {
    return language === 'hi'
      ? 'इस ईमेल से कोई खाता नहीं मिला।'
      : 'No account found with this email.'
  }
  if (code === 'auth/email-already-in-use') {
    return language === 'hi'
      ? 'यह ईमेल पहले से पंजीकृत है।'
      : 'An account with this email already exists.'
  }
  if (code === 'auth/weak-password') {
    return language === 'hi'
      ? 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'
      : 'Password must be at least 6 characters.'
  }
  if (code === 'auth/popup-closed-by-user') {
    return language === 'hi'
      ? 'Google लॉगिन विंडो बंद कर दी गई।'
      : 'Google sign-in popup was closed before finishing.'
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return language === 'hi'
    ? 'प्रमाणीकरण में समस्या आई। कृपया पुनः प्रयास करें।'
    : 'Authentication failed. Please try again.'
}

export function subscribeAuthState(listener: (user: AuthUser | null) => void): () => void {
  authListeners.add(listener)

  let firebaseUnsubscribe: (() => void) | null = null
  let cancelled = false

  if (isDemoFallbackEnabled()) {
    listener(readStoredDemoUser())
  } else {
    void (async () => {
      try {
        const [auth, { onAuthStateChanged }] = await Promise.all([
          getFirebaseAuthInstance(),
          import('firebase/auth'),
        ])
        if (cancelled) return
        firebaseUnsubscribe = onAuthStateChanged(auth, (fbUser) => {
          if (isDemoFallbackEnabled()) return
          if (!fbUser) {
            listener(null)
            return
          }
          const isGoogle = fbUser.providerData.some(
            (item) => item.providerId === 'google.com',
          )
          listener({
            uid: fbUser.uid,
            email: fbUser.email,
            displayName:
              fbUser.displayName || fbUser.email?.split('@')[0] || 'QURA User',
            provider: isGoogle ? 'firebase-google' : 'firebase-email',
          })
        })
      } catch {
        if (!cancelled) {
          demoModeEnabled = true
          listener(readStoredDemoUser())
        }
      }
    })()
  }

  return () => {
    cancelled = true
    authListeners.delete(listener)
    firebaseUnsubscribe?.()
  }
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  const [auth, { signInWithEmailAndPassword }] = await Promise.all([
    getFirebaseAuthInstance(),
    import('firebase/auth'),
  ])
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
  const user: AuthUser = {
    uid: credential.user.uid,
    email: credential.user.email,
    displayName:
      credential.user.displayName ||
      credential.user.email?.split('@')[0] ||
      'QURA Analyst',
    provider: 'firebase-email',
  }
  setDemoFallbackEnabled(false)
  notifyListeners(user)
  return user
}

export async function signUpWithEmail(email: string, password: string): Promise<AuthUser> {
  const [auth, { createUserWithEmailAndPassword }] = await Promise.all([
    getFirebaseAuthInstance(),
    import('firebase/auth'),
  ])
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
  const user: AuthUser = {
    uid: credential.user.uid,
    email: credential.user.email,
    displayName:
      credential.user.displayName ||
      credential.user.email?.split('@')[0] ||
      'QURA Analyst',
    provider: 'firebase-email',
  }
  setDemoFallbackEnabled(false)
  notifyListeners(user)
  return user
}

export async function signInWithGoogle(): Promise<AuthUser> {
  const [auth, { GoogleAuthProvider, signInWithPopup }] = await Promise.all([
    getFirebaseAuthInstance(),
    import('firebase/auth'),
  ])
  const provider = new GoogleAuthProvider()
  const credential = await signInWithPopup(auth, provider)
  const user: AuthUser = {
    uid: credential.user.uid,
    email: credential.user.email,
    displayName:
      credential.user.displayName ||
      credential.user.email?.split('@')[0] ||
      'QURA Analyst',
    provider: 'firebase-google',
  }
  setDemoFallbackEnabled(false)
  notifyListeners(user)
  return user
}

export function signInWithDemoSession(
  displayName = 'Aakash (Demo Analyst)',
  email = 'demo@qura-ai.local',
): AuthUser {
  const demoUser: AuthUser = {
    uid: 'demo-analyst',
    email: email.trim() || 'demo@qura-ai.local',
    displayName: displayName.trim() || 'Demo Analyst',
    provider: 'demo',
  }
  setDemoFallbackEnabled(true)
  saveStoredDemoUser(demoUser)
  notifyListeners(demoUser)
  return demoUser
}

export async function signOutCurrentUser(): Promise<void> {
  saveStoredDemoUser(null)
  if (isFirebaseConfigured && cachedAuth) {
    const { signOut } = await import('firebase/auth')
    await signOut(cachedAuth)
  }
  notifyListeners(null)
}

export async function getAuthIdToken(forceRefresh = false): Promise<string | null> {
  if (!isFirebaseConfigured || isDemoFallbackEnabled()) {
    return null
  }
  try {
    const auth = await getFirebaseAuthInstance()
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady()
    }
    const current = auth.currentUser
    if (!current) return null
    return await current.getIdToken(forceRefresh)
  } catch {
    return null
  }
}
