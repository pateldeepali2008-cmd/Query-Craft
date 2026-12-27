import { getAuthIdToken } from '@/lib/firebaseAuth'
import { buildChatReply, resolveReplyLanguage } from '@/lib/intentRouter'
import type {
  BillingCheckoutOrder,
  ChatExecutionOutcome,
  ChatMessageMode,
  DatasetTarget,
  DeleteWorkspaceTableResponse,
  FeedbackRating,
  Language,
  QueryCraftResponse,
  QueryDataRow,
  QueryExecutionOutcome,
  RecommendedChartType,
  UploadWorkspaceResponse,
  UsageQuotaStatus,
} from '@/types/query'

const VALID_CHART_TYPES: ReadonlySet<RecommendedChartType> = new Set([
  'bar',
  'line',
  'pie',
  'none',
])

const MUTATING_INTENT_RE =
  /\b(drop|delete|truncate|insert|update|alter|create|replace|grant|revoke|exec|execute|outfile|dumpfile)\b/i

export class QueryApiError extends Error {
  readonly isGuardrailError: boolean
  readonly isQuotaError: boolean
  readonly isUploadRequired: boolean
  readonly statusCode?: number

  constructor(
    message: string,
    isGuardrailError = false,
    options: { isQuotaError?: boolean; isUploadRequired?: boolean; statusCode?: number } = {},
  ) {
    super(message)
    this.name = 'QueryApiError'
    this.isGuardrailError = isGuardrailError
    this.isQuotaError = Boolean(options.isQuotaError)
    this.isUploadRequired = Boolean(options.isUploadRequired)
    this.statusCode = options.statusCode
  }
}

export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
}

async function buildAuthorizedHeaders(
  extra: Record<string, string> = {},
  forceRefresh = false,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra }
  const idToken = await getAuthIdToken(forceRefresh)
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`
  }
  return headers
}

export function resolveQueryEndpoint(dataset: DatasetTarget = 'workspace'): string {
  const baseUrl = getApiBaseUrl()
  if (dataset === 'showroom') {
    return baseUrl ? `${baseUrl}/api/showroom/query` : '/api/showroom/query'
  }
  return baseUrl ? `${baseUrl}/api/query` : '/api/query'
}

export function resolveUploadEndpoint(): string {
  const baseUrl = getApiBaseUrl()
  return baseUrl ? `${baseUrl}/upload` : '/upload'
}

export function resolveUsageEndpoint(): string {
  const baseUrl = getApiBaseUrl()
  return baseUrl ? `${baseUrl}/usage` : '/usage'
}

export function resolveBillingCheckoutEndpoint(): string {
  const baseUrl = getApiBaseUrl()
  return baseUrl ? `${baseUrl}/api/billing/checkout` : '/api/billing/checkout'
}

export function resolveDeleteTableEndpoint(tableName: string): string {
  const baseUrl = getApiBaseUrl()
  const encoded = encodeURIComponent(tableName)
  return baseUrl
    ? `${baseUrl}/api/workspace/tables/${encoded}`
    : `/api/workspace/tables/${encoded}`
}

export function resolveChatEndpoint(): string | null {
  const baseUrl = getApiBaseUrl()
  return baseUrl ? `${baseUrl}/api/chat` : null
}

export interface FeedbackSubmissionPayload {
  chatId: string
  messageId: string
  rating: FeedbackRating
  reasons?: string[]
  comment?: string
  mode: ChatMessageMode
  question?: string
  sql?: string
  updatedAt: number
}

export function resolveFeedbackEndpoint(): string | null {
  const baseUrl = getApiBaseUrl()
  return baseUrl ? `${baseUrl}/api/feedback` : null
}

export function submitFeedbackNonBlocking(payload: FeedbackSubmissionPayload): void {
  const endpoint = resolveFeedbackEndpoint()
  if (!endpoint) return

  const controller = new AbortController()
  const timerId = window.setTimeout(() => controller.abort(), 5_000)

  try {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
      signal: controller.signal,
    })
      .catch(() => {
        // Silent fallback: feedback is already persisted locally and in Firestore.
      })
      .finally(() => {
        window.clearTimeout(timerId)
      })
  } catch {
    window.clearTimeout(timerId)
  }
}

export function normalizeQueryResponse(raw: unknown): QueryCraftResponse {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid QURA AI response payload.')
  }

  const outer = raw as Record<string, unknown>
  const record =
    !('summary' in outer) &&
    !('sql' in outer) &&
    outer.result &&
    typeof outer.result === 'object' &&
    !Array.isArray(outer.result)
      ? (outer.result as Record<string, unknown>)
      : outer
  const rawChart =
    typeof record.recommended_chart === 'string'
      ? record.recommended_chart.trim().toLowerCase()
      : 'none'
  const recommendedChart: RecommendedChartType = VALID_CHART_TYPES.has(
    rawChart as RecommendedChartType,
  )
    ? (rawChart as RecommendedChartType)
    : 'none'

  const rawData = Array.isArray(record.data) ? record.data : []
  const data: QueryDataRow[] = rawData.filter(
    (item): item is QueryDataRow =>
      Boolean(item) && typeof item === 'object' && !Array.isArray(item),
  )

  return {
    engine: 'QURA AI',
    summary: typeof record.summary === 'string' ? record.summary.trim() : '',
    recommended_chart: recommendedChart,
    data,
    sql: typeof record.sql === 'string' ? record.sql.trim() : '',
  }
}

function assertSafeMockQuestion(question: string, language: Language): void {
  if (MUTATING_INTENT_RE.test(question)) {
    throw new QueryApiError(
      language === 'hi'
        ? 'सुरक्षा नियम: केवल रीड-ओनली SELECT विश्लेषण क्वेरी ही चलाई जा सकती हैं।'
        : 'Read-only SQL guardrail blocked this request: only safe SELECT analytics queries are permitted.',
      true,
    )
  }
}

function buildMockResponse(question: string, language: Language): QueryCraftResponse {
  const q = question.toLowerCase()

  if (
    q.includes('trend') ||
    q.includes('month') ||
    q.includes('timeline') ||
    q.includes('date') ||
    q.includes('मासिक') ||
    q.includes('ट्रेंड') ||
    q.includes('बिक्री') ||
    q.includes('sales')
  ) {
    return {
      engine: 'QURA AI',
      summary:
        language === 'hi'
          ? 'जनवरी से मार्च 2026 के बीच कुल भुगतान ₹1,90,000 से बढ़कर ₹2,45,000 हो गया। फरवरी और मार्च दोनों में ₹2,45,000 की समान मासिक बिक्री दर्ज हुई।'
          : 'Monthly showroom revenue climbed from 190,000 in January 2026 (2 orders) to 245,000 in both February and March 2026 (3 orders each).',
      recommended_chart: 'line',
      data: [
        { order_month: '2026-01', total_revenue: 190000, order_count: 2 },
        { order_month: '2026-02', total_revenue: 245000, order_count: 3 },
        { order_month: '2026-03', total_revenue: 245000, order_count: 3 },
      ],
      sql: "SELECT DATE_FORMAT(o.Order_Date, '%Y-%m') AS order_month, SUM(p.Amount) AS total_revenue, COUNT(o.Order_Id) AS order_count FROM orders o JOIN payments p ON o.Order_Id = p.Order_Id GROUP BY order_month ORDER BY order_month ASC",
    }
  }

  if (
    q.includes('share') ||
    q.includes('payment') ||
    q.includes('status') ||
    q.includes('mode') ||
    q.includes('distribution') ||
    q.includes('breakdown') ||
    q.includes('शेयर') ||
    q.includes('पेमेंट') ||
    q.includes('भुगतान') ||
    q.includes('स्टेटस')
  ) {
    return {
      engine: 'QURA AI',
      summary:
        language === 'hi'
          ? 'कुल 8 भुगतानों में 4 ऑर्डर Paid (₹2,50,000), 2 ऑर्डर EMI (₹2,40,000), और 2 ऑर्डर Pending (₹1,90,000) स्थिति में हैं।'
          : 'Out of 8 showroom payments, Paid accounts for 4 transactions (250,000), while EMI and Pending account for 2 each (240,000 and 190,000).',
      recommended_chart: 'pie',
      data: [
        { Status: 'Paid', total_amount: 250000, payment_count: 4 },
        { Status: 'EMI', total_amount: 240000, payment_count: 2 },
        { Status: 'Pending', total_amount: 190000, payment_count: 2 },
      ],
      sql: 'SELECT Status, SUM(Amount) AS total_amount, COUNT(*) AS payment_count FROM payments GROUP BY Status ORDER BY total_amount DESC',
    }
  }

  if (
    q.includes('customer') ||
    q.includes('indore') ||
    q.includes('list') ||
    q.includes('directory') ||
    q.includes('employee') ||
    q.includes('ग्राहक') ||
    q.includes('सूची') ||
    q.includes('कर्मचारी')
  ) {
    return {
      engine: 'QURA AI',
      summary:
        language === 'hi'
          ? 'इंदौर शोरूम में कुल 5 प्रमुख ग्राहक रिकॉर्ड दिखाए जा रहे हैं जिनमें विजय नगर, पलासिया, राऊ, स्कीम नं. 78 और बंगाली स्क्वायर क्षेत्र शामिल हैं।'
          : 'Showing 5 showroom customer records from Indore across Vijay Nagar, Palasia, Rau, Scheme no. 78, and Bengali Square.',
      recommended_chart: 'none',
      data: [
        {
          Customer_Id: 101,
          Customer_name: 'Rahul Sharma',
          City: 'Indore',
          Address: 'Vijay nagar',
          Email: 'rahul.sharma@gmail.com',
        },
        {
          Customer_Id: 102,
          Customer_name: 'Aman Verma',
          City: 'Indore',
          Address: 'Palasia',
          Email: 'aman.verma@gmail.com',
        },
        {
          Customer_Id: 103,
          Customer_name: 'Priya Singh',
          City: 'Indore',
          Address: 'Rau',
          Email: 'priya.singh@gmail.com',
        },
        {
          Customer_Id: 104,
          Customer_name: 'Vikas Jain',
          City: 'Indore',
          Address: 'Scheme no. 78',
          Email: 'vikas.jain@gmail.com',
        },
        {
          Customer_Id: 105,
          Customer_name: 'Neha Patel',
          City: 'Indore',
          Address: 'Bengali Square',
          Email: 'neha.patel@gmail.com',
        },
      ],
      sql: 'SELECT Customer_Id, Customer_name, City, Address, Email FROM customers ORDER BY Customer_Id ASC LIMIT 5',
    }
  }

  if (
    q.includes('brand') ||
    q.includes('company') ||
    q.includes('average') ||
    q.includes('avg') ||
    q.includes('ब्रांड') ||
    q.includes('कंपनी')
  ) {
    return {
      engine: 'QURA AI',
      summary:
        language === 'hi'
          ? 'औसत कार कीमत में Bugatti ($1,533,333) सबसे ऊपर है, उसके बाद Ferrari ($325,000) और Mercedes-Benz ($150,000) आते हैं।'
          : 'Bugatti leads catalog average pricing at $1,533,333, followed by Ferrari ($325,000) and Mercedes-Benz ($150,000).',
      recommended_chart: 'bar',
      data: [
        { Company: 'Bugatti', avg_price_usd: 1533333, models: 3 },
        { Company: 'Ferrari', avg_price_usd: 325000, models: 4 },
        { Company: 'Mercedes-Benz', avg_price_usd: 150000, models: 6 },
        { Company: 'Porsche', avg_price_usd: 120000, models: 4 },
        { Company: 'BMW', avg_price_usd: 122000, models: 5 },
      ],
      sql: 'SELECT Company, ROUND(AVG(`Price($)`), 0) AS avg_price_usd, COUNT(*) AS models FROM cars GROUP BY Company ORDER BY avg_price_usd DESC LIMIT 5',
    }
  }

  return {
    engine: 'QURA AI',
    summary:
      language === 'hi'
        ? 'इन्वेंटरी में सबसे महंगी कार Bugatti Ciron ($3,500,000 / 1,800 HP) है, जिसके बाद Centodieci ($900,000) और Ferrari SF90 ($500,000) हैं।'
        : 'Bugatti Ciron tops the showroom inventory at $3,500,000 (1,800 HP), followed by Centodieci ($900,000) and Ferrari SF90 ($500,000).',
    recommended_chart: 'bar',
    data: [
      { Car_Name: 'Ciron', Company: 'Bugatti', 'Price($)': 3500000, 'Power(HP)': 1800 },
      { Car_Name: 'Centodieci', Company: 'Bugatti', 'Price($)': 900000, 'Power(HP)': 1600 },
      { Car_Name: 'SF90', Company: 'Ferrari', 'Price($)': 500000, 'Power(HP)': 1000 },
      { Car_Name: '812 Superfast', Company: 'Ferrari', 'Price($)': 350000, 'Power(HP)': 789 },
      { Car_Name: 'Maybach S-Class', Company: 'Mercedes-Benz', 'Price($)': 250000, 'Power(HP)': 528 },
    ],
    sql: 'SELECT Car_Name, Company, `Price($)`, `Power(HP)` FROM cars ORDER BY `Price($)` DESC LIMIT 5',
  }
}

export async function fetchUsageStatus(
  signal?: AbortSignal,
): Promise<UsageQuotaStatus | null> {
  const endpoint = resolveUsageEndpoint()
  const timeoutController = new AbortController()
  const timerId = window.setTimeout(() => timeoutController.abort(), 5_000)

  const abortFromCaller = () => timeoutController.abort()
  signal?.addEventListener('abort', abortFromCaller, { once: true })

  try {
    const headers = await buildAuthorizedHeaders()
    const res = await fetch(endpoint, {
      method: 'GET',
      headers,
      signal: timeoutController.signal,
    })
    const contentType = res.headers.get('content-type') ?? ''
    if (!res.ok || !contentType.includes('application/json')) {
      return null
    }
    const payload = (await res.json()) as UsageQuotaStatus
    if (!payload || typeof payload !== 'object' || typeof payload.plan !== 'string') {
      return null
    }
    return payload
  } catch {
    return null
  } finally {
    window.clearTimeout(timerId)
    signal?.removeEventListener('abort', abortFromCaller)
  }
}

export async function uploadWorkspaceFiles(
  files: File[],
  mode: 'replace' | 'append' = 'replace',
): Promise<UploadWorkspaceResponse> {
  if (files.length === 0) {
    throw new QueryApiError('Please select at least one CSV or Excel file.')
  }

  const endpoint = resolveUploadEndpoint()
  const formData = new FormData()
  for (const file of files) {
    formData.append('files', file, file.name)
  }
  formData.append('mode', mode)

  const headers = await buildAuthorizedHeaders()
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: formData,
  })

  const contentType = res.headers.get('content-type') ?? ''
  if (!res.ok) {
    let detail = `Upload failed (HTTP ${res.status}).`
    if (contentType.includes('application/json')) {
      const errPayload = (await res.json()) as Record<string, unknown>
      const errText = errPayload.detail ?? errPayload.message ?? errPayload.error
      if (typeof errText === 'string' && errText.trim()) {
        detail = errText.trim()
      }
    }
    throw new QueryApiError(detail, false, {
      isQuotaError: res.status === 429,
      statusCode: res.status,
    })
  }

  if (!contentType.includes('application/json')) {
    throw new QueryApiError('Backend returned a non-JSON response during upload.')
  }

  return (await res.json()) as UploadWorkspaceResponse
}

export async function deleteWorkspaceTable(
  tableName: string,
): Promise<DeleteWorkspaceTableResponse> {
  const trimmed = tableName.trim()
  if (!trimmed) {
    throw new QueryApiError('Table name is required.')
  }

  const endpoint = resolveDeleteTableEndpoint(trimmed)
  const headers = await buildAuthorizedHeaders()
  const res = await fetch(endpoint, {
    method: 'DELETE',
    headers,
  })

  const contentType = res.headers.get('content-type') ?? ''
  if (!res.ok) {
    let detail = `Failed to remove table (HTTP ${res.status}).`
    if (contentType.includes('application/json')) {
      const errPayload = (await res.json()) as Record<string, unknown>
      const errText = errPayload.detail ?? errPayload.message ?? errPayload.error
      if (typeof errText === 'string' && errText.trim()) {
        detail = errText.trim()
      }
    }
    throw new QueryApiError(detail, false, { statusCode: res.status })
  }

  if (!contentType.includes('application/json')) {
    throw new QueryApiError('Backend returned a non-JSON response while deleting table.')
  }

  return (await res.json()) as DeleteWorkspaceTableResponse
}

export async function createBillingCheckoutOrder(): Promise<BillingCheckoutOrder> {
  const endpoint = resolveBillingCheckoutEndpoint()
  const requestCheckout = async (forceRefresh: boolean) => {
    const headers = await buildAuthorizedHeaders(
      { 'Content-Type': 'application/json' },
      forceRefresh,
    )
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    })
  }

  let res = await requestCheckout(false)
  if (res.status === 401) {
    const refreshedToken = await getAuthIdToken(true)
    if (refreshedToken) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${refreshedToken}`,
        },
        body: JSON.stringify({}),
      })
    }
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (!res.ok) {
    let detail = `Checkout request failed (HTTP ${res.status}).`
    if (contentType.includes('application/json')) {
      const errPayload = (await res.json()) as Record<string, unknown>
      const errText = errPayload.detail ?? errPayload.message ?? errPayload.error
      if (typeof errText === 'string' && errText.trim()) {
        detail = errText.trim()
      }
    }
    throw new QueryApiError(detail, false, { statusCode: res.status })
  }

  if (!contentType.includes('application/json')) {
    throw new QueryApiError('Backend returned a non-JSON response for billing checkout.')
  }

  const payload = (await res.json()) as Partial<BillingCheckoutOrder>
  if (
    !payload ||
    typeof payload.order_id !== 'string' ||
    !payload.order_id.trim() ||
    typeof payload.key_id !== 'string' ||
    !payload.key_id.trim()
  ) {
    throw new QueryApiError('Incomplete Razorpay checkout order payload received.')
  }

  return {
    order_id: payload.order_id,
    amount: Number(payload.amount) || 199900,
    currency: typeof payload.currency === 'string' ? payload.currency : 'INR',
    key_id: payload.key_id,
    plan_tier: typeof payload.plan_tier === 'string' ? payload.plan_tier : 'business_pro',
  }
}

export async function executeQuery(
  question: string,
  options: {
    language?: Language
    signal?: AbortSignal
    forceMock?: boolean
    dataset?: DatasetTarget
  } = {},
): Promise<QueryExecutionOutcome> {
  const trimmed = question.trim()
  const language = options.language ?? 'en'
  const dataset: DatasetTarget = options.dataset ?? 'workspace'
  const isLegacyShowroom = dataset === 'showroom'

  if (!trimmed) {
    throw new QueryApiError(
      language === 'hi'
        ? 'कृपया कोई प्रश्न दर्ज करें।'
        : 'Please enter a business analytics question.',
    )
  }

  assertSafeMockQuestion(trimmed, language)

  if (options.forceMock && isLegacyShowroom) {
    return {
      response: buildMockResponse(trimmed, language),
      source: 'mock',
      isMock: true,
      fallbackReason: 'Legacy Showroom Demo mode active',
    }
  }

  const endpoint = resolveQueryEndpoint(dataset)
  const timeoutController = new AbortController()
  const timerId = window.setTimeout(() => timeoutController.abort(), 25_000)

  const abortFromCaller = () => timeoutController.abort()
  options.signal?.addEventListener('abort', abortFromCaller, { once: true })

  try {
    const headers = await buildAuthorizedHeaders({ 'Content-Type': 'application/json' })
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ question: trimmed, dataset }),
      signal: timeoutController.signal,
    })

    const contentType = res.headers.get('content-type') ?? ''
    if (res.status === 429) {
      let detail =
        language === 'hi'
          ? 'दैनिक या मासिक प्रश्न सीमा पूरी हो गई है। जारी रखने के लिए Business Pro में अपग्रेड करें।'
          : 'Prompt quota limit reached. Upgrade to Business Pro for 5,000 prompts/month.'
      if (contentType.includes('application/json')) {
        const errPayload = (await res.json()) as Record<string, unknown>
        const errText = errPayload.detail ?? errPayload.message
        if (typeof errText === 'string' && errText.trim()) {
          detail = errText.trim()
        }
      }
      throw new QueryApiError(detail, false, { isQuotaError: true, statusCode: 429 })
    }

    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 422) {
      let detail = `Request rejected by backend (HTTP ${res.status}).`
      if (contentType.includes('application/json')) {
        const errPayload = (await res.json()) as Record<string, unknown>
        const errText =
          errPayload.detail ?? errPayload.message ?? errPayload.error
        if (typeof errText === 'string' && errText.trim()) {
          detail = errText.trim()
        }
      }
      const needsUpload = /upload\s+csv|no dataset|no uploaded/i.test(detail)
      throw new QueryApiError(detail, res.status !== 401 && !needsUpload, {
        isUploadRequired: needsUpload,
        statusCode: res.status,
      })
    }

    if (!res.ok || !contentType.includes('application/json')) {
      if (isLegacyShowroom) {
        return {
          response: buildMockResponse(trimmed, language),
          source: 'mock',
          isMock: true,
          fallbackReason: `Legacy Showroom Demo fallback (HTTP ${res.status})`,
        }
      }
      let detail = `Workspace query unavailable (HTTP ${res.status}). Upload a CSV/Excel file and verify backend settings.`
      if (contentType.includes('application/json')) {
        const errPayload = (await res.json()) as Record<string, unknown>
        const errText = errPayload.detail ?? errPayload.message
        if (typeof errText === 'string' && errText.trim()) {
          detail = errText.trim()
        }
      }
      throw new QueryApiError(detail, false, { statusCode: res.status })
    }

    const payload: unknown = await res.json()
    const payloadObj =
      payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
    const backendIsMock =
      payloadObj?.isMock === true || payloadObj?.is_mock === true

    return {
      response: normalizeQueryResponse(payload),
      source: backendIsMock ? 'mock' : 'live',
      isMock: backendIsMock,
    }
  } catch (error) {
    if (error instanceof QueryApiError) {
      throw error
    }
    if (options.signal?.aborted) {
      throw error
    }
    if (isLegacyShowroom) {
      return {
        response: buildMockResponse(trimmed, language),
        source: 'mock',
        isMock: true,
        fallbackReason: 'Backend offline — using opted-in Legacy Showroom Demo',
      }
    }

    throw new QueryApiError(
      language === 'hi'
        ? 'अपनी CSV या Excel फ़ाइल पर सवाल पूछने के लिए पहले फ़ाइल अपलोड करें और FastAPI बैकएंड चालू रखें।'
        : 'Upload a CSV or Excel file first and ensure the FastAPI backend is running to analyze your workspace data.',
      false,
      { isUploadRequired: true },
    )
  } finally {
    window.clearTimeout(timerId)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }
}

function extractChatReplyText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  for (const key of ['reply', 'summary', 'message', 'response', 'text']) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return null
}

export async function executeChat(
  prompt: string,
  options: {
    language?: Language
    signal?: AbortSignal
  } = {},
): Promise<ChatExecutionOutcome> {
  const trimmed = prompt.trim()
  const language = options.language ?? 'en'
  const fallbackReply = buildChatReply(trimmed, language)
  const endpoint = resolveChatEndpoint()

  if (!trimmed || !endpoint) {
    return {
      reply: fallbackReply,
      source: 'mock',
      isMock: true,
    }
  }

  const timeoutController = new AbortController()
  const timerId = window.setTimeout(() => timeoutController.abort(), 6_000)

  const abortFromCaller = () => timeoutController.abort()
  options.signal?.addEventListener('abort', abortFromCaller, { once: true })

  try {
    const headers = await buildAuthorizedHeaders({ 'Content-Type': 'application/json' })
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: trimmed,
        question: trimmed,
        language: resolveReplyLanguage(trimmed, language),
      }),
      signal: timeoutController.signal,
    })

    const contentType = res.headers.get('content-type') ?? ''
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        reply: fallbackReply,
        source: 'mock',
        isMock: true,
      }
    }

    const payload: unknown = await res.json()
    const reply = extractChatReplyText(payload)
    if (!reply) {
      return {
        reply: fallbackReply,
        source: 'mock',
        isMock: true,
      }
    }

    const payloadObj =
      payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
    const backendIsMock =
      payloadObj?.isMock === true || payloadObj?.is_mock === true

    return {
      reply,
      source: backendIsMock ? 'mock' : 'live',
      isMock: backendIsMock,
    }
  } catch (error) {
    if (options.signal?.aborted) {
      throw error
    }
    return {
      reply: fallbackReply,
      source: 'mock',
      isMock: true,
    }
  } finally {
    window.clearTimeout(timerId)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }
}
