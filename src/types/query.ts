export type RecommendedChartType = 'bar' | 'line' | 'pie' | 'none'

export type ChartViewTab = 'bar' | 'line' | 'pie' | 'table' | 'sql'

export type PlanTier = 'free' | 'pro'

export type DatasetTarget = 'auto' | 'workspace' | 'showroom'

export interface WorkspaceTableSummary {
  table_name: string
  row_count: number
  columns: string[]
}

export interface UsageQuotaStatus {
  uid: string
  auth_verified: boolean
  plan: PlanTier
  plan_label: string
  price_inr: number
  prompts_used: number
  prompts_limit: number
  prompts_remaining: number
  prompt_window: 'day' | 'month'
  files_used: number
  files_limit: number | null
  files_remaining: number | null
  file_window: 'day' | 'month'
  unlimited_files: boolean
  workspace_ready: boolean
  tables: WorkspaceTableSummary[]
}

export interface UploadIngestedItem {
  filename: string
  table_name: string
  rows_added: number
  total_rows: number
  columns: string[]
}

export interface UploadWorkspaceResponse {
  ok: boolean
  uid: string
  ingested: UploadIngestedItem[]
  tables: WorkspaceTableSummary[]
  usage: UsageQuotaStatus
}

export interface DeleteWorkspaceTableResponse {
  ok: boolean
  deleted_table: string
  tables: WorkspaceTableSummary[]
  usage: UsageQuotaStatus
}

export interface BillingCheckoutOrder {
  order_id: string
  amount: number
  currency: string
  key_id: string
  plan_tier: string
}

export type QueryDataRow = Record<string, unknown>

export interface QueryCraftResponse {
  engine: 'QURA AI'
  summary: string
  recommended_chart: RecommendedChartType
  data: QueryDataRow[]
  sql: string
}

export type QuerySource = 'live' | 'mock'

export interface QueryExecutionOutcome {
  response: QueryCraftResponse
  source: QuerySource
  isMock: boolean
  fallbackReason?: string
}

export interface ChatExecutionOutcome {
  reply: string
  source: QuerySource
  isMock: boolean
}

export type Language = 'hi' | 'en'
export type Theme = 'light' | 'dark'

export type ChatMessageMode = 'chat' | 'sql'

export type FeedbackRating = 'up' | 'down'

export interface MessageFeedback {
  rating: FeedbackRating
  reasons?: string[]
  comment?: string
  submitted?: boolean
  updatedAt: number
}

export interface PersistedChatMessage {
  id: string
  role: 'user' | 'assistant'
  mode: ChatMessageMode
  content: string
  createdAt: number
  outcome?: QueryExecutionOutcome
  error?: string
  feedback?: MessageFeedback
}

export interface ChatThread {
  id: string
  title: string
  updatedAt: number
  language: Language
  messages: PersistedChatMessage[]
}
