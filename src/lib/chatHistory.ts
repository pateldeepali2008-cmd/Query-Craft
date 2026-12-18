import {
  getFirebaseApp,
  isFirebaseConfigured,
  type AuthUser,
} from '@/lib/firebaseAuth'
import { normalizeQueryResponse } from '@/services/queryApi'
import type {
  ChatMessageMode,
  ChatThread,
  Language,
  MessageFeedback,
  PersistedChatMessage,
  QueryExecutionOutcome,
} from '@/types/query'

const THREADS_KEY_PREFIX = 'qura_chats_v1:'
const ACTIVE_CHAT_KEY_PREFIX = 'qura_active_chat_v1:'
const LAST_SCOPE_KEY = 'qura_last_auth_scope_v1'
const MAX_LOCAL_THREADS = 30
const MAX_CLOUD_THREADS = 30
const MAX_PERSISTED_ROWS = 150

export function resolveStorageScope(user: AuthUser | null): string {
  if (!user || user.provider === 'demo') return 'local'
  return `uid:${user.uid}`
}

export function isCloudSyncUser(user: AuthUser | null): user is AuthUser {
  return Boolean(isFirebaseConfigured && user && user.provider !== 'demo')
}

export function loadLastAuthScope(): string {
  try {
    const raw = window.localStorage.getItem(LAST_SCOPE_KEY)
    if (raw && (raw === 'local' || raw.startsWith('uid:'))) {
      return raw
    }
  } catch {
    // Ignore storage restrictions.
  }
  return 'local'
}

export function saveLastAuthScope(scope: string): void {
  try {
    window.localStorage.setItem(LAST_SCOPE_KEY, scope)
  } catch {
    // Ignore storage restrictions.
  }
}

export function createThreadTitle(question: string): string {
  const compact = question.trim().replace(/\s+/g, ' ')
  if (!compact) return 'Untitled chat'
  return compact.length > 48 ? `${compact.slice(0, 47)}…` : compact
}

export function createThreadId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function sanitizeJsonValue(value: unknown): unknown {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return null
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        out[key] = sanitizeJsonValue(val)
      }
    }
    return out
  }
  return String(value)
}

function sanitizeFeedback(raw: unknown): MessageFeedback | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const item = raw as Record<string, unknown>
  const rating = item.rating === 'up' || item.rating === 'down' ? item.rating : null
  if (!rating) return undefined

  const reasons = Array.isArray(item.reasons)
    ? item.reasons
        .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        .map((r) => r.trim())
        .slice(0, 10)
    : undefined

  const comment =
    typeof item.comment === 'string' && item.comment.trim()
      ? item.comment.trim().slice(0, 500)
      : undefined

  const updatedAt =
    typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
      ? item.updatedAt
      : Date.now()

  const feedback: MessageFeedback = {
    rating,
    updatedAt,
  }
  if (reasons && reasons.length > 0) {
    feedback.reasons = reasons
  }
  if (comment) {
    feedback.comment = comment
  }
  if (item.submitted === true) {
    feedback.submitted = true
  }
  return feedback
}

function sanitizeMessage(
  raw: unknown,
): PersistedChatMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null
  const role = item.role === 'user' || item.role === 'assistant' ? item.role : null
  if (!id || !role) return null

  const mode: ChatMessageMode = item.mode === 'sql' ? 'sql' : 'chat'
  const content = typeof item.content === 'string' ? item.content : ''
  const createdAt =
    typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
      ? item.createdAt
      : Date.now()

  const clean: PersistedChatMessage = {
    id,
    role,
    mode,
    content,
    createdAt,
  }

  if (typeof item.error === 'string' && item.error.trim()) {
    clean.error = item.error.trim()
  }

  const cleanFeedback = sanitizeFeedback(item.feedback)
  if (cleanFeedback) {
    clean.feedback = cleanFeedback
  }

  if (item.outcome && typeof item.outcome === 'object') {
    try {
      const outObj = item.outcome as Record<string, unknown>
      const normalized = normalizeQueryResponse(outObj.response)
      const cappedRows = normalized.data
        .slice(0, MAX_PERSISTED_ROWS)
        .map((row) => sanitizeJsonValue(row) as Record<string, unknown>)
      const source = outObj.source === 'live' ? 'live' : 'mock'
      const isMock =
        typeof outObj.isMock === 'boolean' ? outObj.isMock : source === 'mock'
      const outcome: QueryExecutionOutcome = {
        response: {
          ...normalized,
          data: cappedRows,
        },
        source,
        isMock,
      }
      if (typeof outObj.fallbackReason === 'string' && outObj.fallbackReason) {
        outcome.fallbackReason = outObj.fallbackReason
      }
      clean.outcome = outcome
    } catch {
      // Drop malformed outcome payloads gracefully.
    }
  }

  return clean
}

function sanitizeThread(raw: unknown): ChatThread | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null
  if (!id) return null

  const title =
    typeof item.title === 'string' && item.title.trim()
      ? item.title.trim()
      : 'Untitled chat'
  const updatedAt =
    typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
      ? item.updatedAt
      : Date.now()
  const language: Language = item.language === 'hi' ? 'hi' : 'en'
  const rawMessages = Array.isArray(item.messages) ? item.messages : []
  const messages = rawMessages
    .map(sanitizeMessage)
    .filter((m): m is PersistedChatMessage => m !== null)

  return {
    id,
    title,
    updatedAt,
    language,
    messages,
  }
}

export function sortThreads(threads: ChatThread[]): ChatThread[] {
  return [...threads].sort((a, b) => b.updatedAt - a.updatedAt)
}

export function mergeThreads(primary: ChatThread[], secondary: ChatThread[]): ChatThread[] {
  const byId = new Map<string, ChatThread>()
  for (const thread of secondary) {
    byId.set(thread.id, thread)
  }
  for (const thread of primary) {
    const existing = byId.get(thread.id)
    if (!existing || thread.updatedAt >= existing.updatedAt) {
      byId.set(thread.id, thread)
    }
  }
  return sortThreads(Array.from(byId.values())).slice(0, MAX_LOCAL_THREADS)
}

export function loadLocalThreads(scope: string): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(`${THREADS_KEY_PREFIX}${scope}`)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = parsed
      .map(sanitizeThread)
      .filter((item): item is ChatThread => item !== null)
    return sortThreads(valid)
  } catch {
    return []
  }
}

function trimThreadsForQuota(threads: ChatThread[]): ChatThread[] {
  const trimmed = sortThreads(threads).slice(0, Math.min(threads.length, 12))
  return trimmed.map((thread, idx) => {
    if (idx < 3) return thread
    return {
      ...thread,
      messages: thread.messages.map((msg) =>
        msg.outcome
          ? {
              ...msg,
              outcome: {
                ...msg.outcome,
                response: {
                  ...msg.outcome.response,
                  data: msg.outcome.response.data.slice(0, 20),
                },
              },
            }
          : msg,
      ),
    }
  })
}

export function saveLocalThreads(scope: string, threads: ChatThread[]): void {
  const storageKey = `${THREADS_KEY_PREFIX}${scope}`
  const prepared = sortThreads(threads)
    .slice(0, MAX_LOCAL_THREADS)
    .map((t) => sanitizeThread(t))
    .filter((t): t is ChatThread => t !== null)

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(prepared))
  } catch {
    // Guard against QuotaExceededError by compacting older threads once.
    try {
      const compact = trimThreadsForQuota(prepared)
      window.localStorage.setItem(storageKey, JSON.stringify(compact))
    } catch {
      // Last-resort guard: keep the newest thread only or skip silently.
      try {
        if (prepared.length > 0) {
          window.localStorage.setItem(storageKey, JSON.stringify([prepared[0]]))
        }
      } catch {
        // Ignore unrecoverable storage quota errors.
      }
    }
  }
}

export function loadActiveChatId(scope: string): string | null {
  try {
    const raw = window.localStorage.getItem(`${ACTIVE_CHAT_KEY_PREFIX}${scope}`)
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export function saveActiveChatId(scope: string, chatId: string | null): void {
  const key = `${ACTIVE_CHAT_KEY_PREFIX}${scope}`
  try {
    if (!chatId) {
      window.localStorage.removeItem(key)
    } else {
      window.localStorage.setItem(key, chatId)
    }
  } catch {
    // Ignore storage restrictions.
  }
}

export async function fetchCloudThreads(uid: string): Promise<ChatThread[] | null> {
  if (!isFirebaseConfigured || !uid.trim()) return null
  try {
    const [app, firestore] = await Promise.all([
      getFirebaseApp(),
      import('firebase/firestore'),
    ])
    const db = firestore.getFirestore(app)
    const chatsRef = firestore.collection(db, 'users', uid, 'chats')
    const q = firestore.query(
      chatsRef,
      firestore.orderBy('updatedAt', 'desc'),
      firestore.limit(MAX_CLOUD_THREADS),
    )
    const snapshot = await firestore.getDocs(q)
    const threads: ChatThread[] = []
    snapshot.forEach((docSnap) => {
      const parsed = sanitizeThread({ id: docSnap.id, ...docSnap.data() })
      if (parsed) threads.push(parsed)
    })
    return sortThreads(threads)
  } catch {
    return null
  }
}

export async function syncCloudThread(uid: string, thread: ChatThread): Promise<boolean> {
  if (!isFirebaseConfigured || !uid.trim()) return false
  try {
    const [app, firestore] = await Promise.all([
      getFirebaseApp(),
      import('firebase/firestore'),
    ])
    const db = firestore.getFirestore(app)
    const docRef = firestore.doc(db, 'users', uid, 'chats', thread.id)
    const cleanPayload = sanitizeJsonValue(sanitizeThread(thread)) as Record<
      string,
      unknown
    >
    await firestore.setDoc(docRef, cleanPayload, { merge: true })
    return true
  } catch {
    return false
  }
}

export async function deleteCloudThread(uid: string, chatId: string): Promise<boolean> {
  if (!isFirebaseConfigured || !uid.trim() || !chatId.trim()) return false
  try {
    const [app, firestore] = await Promise.all([
      getFirebaseApp(),
      import('firebase/firestore'),
    ])
    const db = firestore.getFirestore(app)
    const docRef = firestore.doc(db, 'users', uid, 'chats', chatId)
    await firestore.deleteDoc(docRef)
    return true
  } catch {
    return false
  }
}
