export type RecommendedChartType = 'bar' | 'line' | 'pie' | 'none'

export type ChartViewTab = 'bar' | 'line' | 'pie' | 'table' | 'sql'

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
