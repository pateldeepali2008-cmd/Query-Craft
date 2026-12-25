import type { Language, QueryDataRow, QuerySource } from '@/types/query'

export interface PdfExportOptions {
  prompt?: string
  summary: string
  sql: string
  data: QueryDataRow[]
  source: QuerySource
  isMock?: boolean
  language: Language
  filenameBase?: string
  includeSql?: boolean
}

const REPORT_STYLES = `
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    padding: 24px;
    background: #ffffff;
    color: #0f172a;
    font-family: 'Inter', 'Noto Sans Devanagari', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 13px;
    line-height: 1.55;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .report-shell {
    max-width: 900px;
    margin: 0 auto;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    margin-bottom: 16px;
  }
  .toolbar-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: #334155;
    cursor: pointer;
    user-select: none;
    margin-right: auto;
  }
  .toolbar-btn {
    border: 1px solid #cbd5e1;
    background: #2864ce;
    color: #ffffff;
    border-radius: 8px;
    padding: 8px 14px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .toolbar-btn-secondary {
    background: #ffffff;
    color: #334155;
  }
  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 14px;
    border-bottom: 2px solid #2864ce;
  }
  .brand {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #0f172a;
  }
  .tagline {
    margin-top: 2px;
    font-size: 12px;
    color: #475569;
  }
  .meta {
    text-align: right;
    font-size: 11px;
    color: #475569;
  }
  .badge {
    display: inline-block;
    margin-bottom: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }
  .badge-live {
    background: #ecfdf5;
    color: #065f46;
    border: 1px solid #a7f3d0;
  }
  .badge-mock {
    background: #fffbeb;
    color: #92400e;
    border: 1px solid #fde68a;
  }
  .section {
    margin-top: 18px;
  }
  .section-title {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #475569;
  }
  .card {
    margin: 0;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .prompt-text {
    font-size: 14px;
    font-weight: 600;
    color: #0f172a;
  }
  .sql-code {
    margin: 0;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
    font-size: 11.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    color: #0f172a;
  }
  .is-hidden {
    display: none !important;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 4px;
    font-size: 11.5px;
  }
  caption {
    text-align: left;
    margin-bottom: 6px;
    font-size: 11px;
    color: #64748b;
  }
  thead th {
    background: #f1f5f9;
    color: #1e3a8a;
    font-weight: 700;
    text-align: left;
    padding: 8px 10px;
    border: 1px solid #cbd5e1;
    word-break: break-word;
  }
  tbody td {
    padding: 7px 10px;
    border: 1px solid #e2e8f0;
    vertical-align: top;
    word-break: break-word;
    font-variant-numeric: tabular-nums;
  }
  tbody tr:nth-child(even) {
    background: #f8fafc;
  }
  tr {
    break-inside: avoid;
  }
  .report-footer {
    margin-top: 22px;
    padding-top: 10px;
    border-top: 1px solid #e2e8f0;
    font-size: 11px;
    color: #64748b;
    text-align: center;
  }
  @media print {
    @page {
      size: auto;
      margin: 14mm;
    }
    @page {
      @top-left {
        content: none;
      }
      @top-center {
        content: none;
      }
      @top-right {
        content: none;
      }
      @bottom-left {
        content: none;
      }
      @bottom-center {
        content: none;
      }
      @bottom-right {
        content: none;
      }
    }
    body {
      padding: 0;
    }
    .no-print {
      display: none !important;
    }
  }
`

function collectColumns(rows: QueryDataRow[]): string[] {
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) seen.add(key)
    }
  }
  return Array.from(seen)
}

export function cleanReportText(value: string): string {
  return value.replace(/\\+\$/g, '$')
}

function stringifyCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') {
    try {
      return cleanReportText(JSON.stringify(value))
    } catch {
      return cleanReportText(String(value))
    }
  }
  return cleanReportText(String(value))
}

export function escapeCsvCell(raw: unknown): string {
  const text = stringifyCell(raw)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

export function buildExportFilename(
  baseName: string | undefined,
  ext: 'csv' | 'pdf',
  isMock = false,
): string {
  const cleaned = (baseName ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  const slug = cleaned || 'qura-ai-analytics-report'
  const suffix = ext === 'csv' && isMock ? '-demo-mock' : ''
  return `${slug}${suffix}.${ext}`
}

export function serializeRowsToCsv(rows: QueryDataRow[]): string {
  if (rows.length === 0) return ''
  const columns = collectColumns(rows)
  if (columns.length === 0) return ''

  const headerLine = columns.map((col) => escapeCsvCell(col)).join(',')
  const bodyLines = rows.map((row) =>
    columns.map((col) => escapeCsvCell(row[col])).join(','),
  )
  return [headerLine, ...bodyLines].join('\r\n')
}

export function downloadRowsAsCsv(
  rows: QueryDataRow[],
  filenameBase?: string,
  isMock = false,
): boolean {
  const csv = serializeRowsToCsv(rows)
  if (!csv) return false

  // Prepend UTF-8 BOM so Excel and Google Sheets preserve Hindi/Unicode characters.
  const blob = new Blob([`\uFEFF${csv}`], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = buildExportFilename(filenameBase, 'csv', isMock)
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()

  window.setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
  return true
}

function createTextSection(
  doc: Document,
  title: string,
  bodyText: string,
  variant: 'prompt' | 'summary' | 'sql',
): HTMLElement {
  const section = doc.createElement('section')
  section.className = 'section'

  const heading = doc.createElement('h2')
  heading.className = 'section-title'
  heading.textContent = title
  section.appendChild(heading)

  if (variant === 'sql') {
    const pre = doc.createElement('pre')
    pre.className = 'sql-code'
    const code = doc.createElement('code')
    code.textContent = bodyText
    pre.appendChild(code)
    section.appendChild(pre)
    return section
  }

  const p = doc.createElement('p')
  p.className = variant === 'prompt' ? 'card prompt-text' : 'card'
  p.textContent = bodyText
  section.appendChild(p)
  return section
}

function populateReportDocument(
  doc: Document,
  options: PdfExportOptions,
  includeToolbar: boolean,
): {
  printButton: HTMLButtonElement | null
  closeButton: HTMLButtonElement | null
  sqlToggle: HTMLInputElement | null
  sqlSection: HTMLElement | null
} {
  const isHi = options.language === 'hi'
  const showSqlByDefault = options.includeSql !== false
  const isMock =
    typeof options.isMock === 'boolean'
      ? options.isMock
      : options.source === 'mock'
  const baseSlug = buildExportFilename(
    options.filenameBase || options.prompt,
    'pdf',
  ).replace(/\.pdf$/i, '')

  doc.title = baseSlug
  doc.documentElement.lang = options.language

  doc.head.replaceChildren()
  doc.body.replaceChildren()

  const metaCharset = doc.createElement('meta')
  metaCharset.setAttribute('charset', 'UTF-8')
  doc.head.appendChild(metaCharset)

  const style = doc.createElement('style')
  style.textContent = REPORT_STYLES
  doc.head.appendChild(style)

  const shell = doc.createElement('main')
  shell.className = 'report-shell'

  let printButton: HTMLButtonElement | null = null
  let closeButton: HTMLButtonElement | null = null
  let sqlToggle: HTMLInputElement | null = null

  if (includeToolbar) {
    const toolbar = doc.createElement('div')
    toolbar.className = 'toolbar no-print'

    const toggleWrap = doc.createElement('label')
    toggleWrap.className = 'toolbar-toggle'
    toggleWrap.setAttribute('for', 'qura-pdf-sql-toggle')
    sqlToggle = doc.createElement('input')
    sqlToggle.type = 'checkbox'
    sqlToggle.id = 'qura-pdf-sql-toggle'
    sqlToggle.checked = showSqlByDefault
    const toggleLabel = doc.createElement('span')
    toggleLabel.textContent = isHi ? 'SQL क्वेरी दिखाएँ' : 'Include READ-ONLY SQL QUERY'
    toggleWrap.appendChild(sqlToggle)
    toggleWrap.appendChild(toggleLabel)

    printButton = doc.createElement('button')
    printButton.type = 'button'
    printButton.className = 'toolbar-btn'
    printButton.textContent = isHi ? 'प्रिंट / PDF सहेजें' : 'Print / Save PDF'

    closeButton = doc.createElement('button')
    closeButton.type = 'button'
    closeButton.className = 'toolbar-btn toolbar-btn-secondary'
    closeButton.textContent = isHi ? 'बंद करें' : 'Close'

    toolbar.appendChild(toggleWrap)
    toolbar.appendChild(printButton)
    toolbar.appendChild(closeButton)
    shell.appendChild(toolbar)
  }

  const header = doc.createElement('header')
  header.className = 'header'

  const brandBlock = doc.createElement('div')
  const brand = doc.createElement('div')
  brand.className = 'brand'
  brand.textContent = 'QURA AI'
  const tagline = doc.createElement('div')
  tagline.className = 'tagline'
  tagline.textContent = 'Talk Data. See Insights.'
  brandBlock.appendChild(brand)
  brandBlock.appendChild(tagline)

  const meta = doc.createElement('div')
  meta.className = 'meta'
  const badge = doc.createElement('div')
  badge.className = `badge ${isMock ? 'badge-mock' : 'badge-live'}`
  badge.textContent = isMock
    ? isHi
      ? 'डेमो डेटा (मॉक)'
      : 'Demo Mock Response'
    : isHi
      ? 'लाइव QURA AI'
      : 'Live QURA AI'

  const timestamp = doc.createElement('div')
  timestamp.textContent = new Intl.DateTimeFormat(isHi ? 'hi-IN' : 'en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date())

  const rowSummary = doc.createElement('div')
  rowSummary.textContent = isHi
    ? `${options.data.length} पंक्तियाँ`
    : `${options.data.length} rows`

  meta.appendChild(badge)
  meta.appendChild(timestamp)
  meta.appendChild(rowSummary)
  header.appendChild(brandBlock)
  header.appendChild(meta)
  shell.appendChild(header)

  const promptText = cleanReportText(
    options.prompt?.trim() ||
      options.filenameBase?.trim() ||
      (isHi ? 'डेटा विश्लेषण' : 'Analytics query'),
  )
  shell.appendChild(
    createTextSection(
      doc,
      isHi ? 'प्रश्‍न (Prompt)' : 'User Prompt',
      promptText,
      'prompt',
    ),
  )

  const summaryText = cleanReportText(
    options.summary.trim() || (isHi ? 'कोई सारांश उपलब्ध नहीं।' : 'No summary available.'),
  )
  shell.appendChild(
    createTextSection(
      doc,
      isHi ? 'विश्लेषण सारांश (Summary)' : 'Summary',
      summaryText,
      'summary',
    ),
  )

  let sqlSection: HTMLElement | null = null
  if (includeToolbar || showSqlByDefault) {
    sqlSection = createTextSection(
      doc,
      isHi ? 'रीड-ओनली SQL क्वेरी' : 'READ-ONLY SQL QUERY',
      options.sql.trim() || '-- No SQL query generated --',
      'sql',
    )
    if (!showSqlByDefault) {
      sqlSection.classList.add('is-hidden')
    }
    shell.appendChild(sqlSection)
  }

  const tableSection = doc.createElement('section')
  tableSection.className = 'section'
  const tableHeading = doc.createElement('h2')
  tableHeading.className = 'section-title'
  tableHeading.textContent = isHi ? 'डेटा तालिका (Data Table)' : 'Data Table'
  tableSection.appendChild(tableHeading)

  const columns = collectColumns(options.data)
  if (options.data.length === 0 || columns.length === 0) {
    const emptyNote = doc.createElement('p')
    emptyNote.className = 'card'
    emptyNote.textContent = isHi
      ? 'इस प्रश्न के लिए कोई रिकॉर्ड नहीं मिला।'
      : 'No matching rows were returned.'
    tableSection.appendChild(emptyNote)
  } else {
    const table = doc.createElement('table')
    const caption = doc.createElement('caption')
    caption.textContent = isHi
      ? `कुल ${options.data.length} परिणाम पंक्तियाँ`
      : `Showing ${options.data.length} result rows`
    table.appendChild(caption)

    const thead = doc.createElement('thead')
    const headRow = doc.createElement('tr')
    for (const col of columns) {
      const th = doc.createElement('th')
      th.scope = 'col'
      th.textContent = col
      headRow.appendChild(th)
    }
    thead.appendChild(headRow)
    table.appendChild(thead)

    const tbody = doc.createElement('tbody')
    for (const row of options.data) {
      const tr = doc.createElement('tr')
      for (const col of columns) {
        const td = doc.createElement('td')
        const raw = row[col]
        td.textContent =
          raw === null || raw === undefined || raw === ''
            ? '—'
            : stringifyCell(raw)
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    tableSection.appendChild(table)
  }

  shell.appendChild(tableSection)

  const reportFooter = doc.createElement('footer')
  reportFooter.className = 'report-footer'
  reportFooter.textContent = 'Powered by QURA AI · Query-Craft'
  shell.appendChild(reportFooter)

  doc.body.appendChild(shell)

  return { printButton, closeButton, sqlToggle, sqlSection }
}

export function exportAnalysisAsPdf(options: PdfExportOptions): boolean {
  try {
    const popup = window.open('', '_blank', 'width=940,height=740')
    if (popup && popup.document) {
      const { printButton, closeButton, sqlToggle, sqlSection } =
        populateReportDocument(popup.document, options, true)
      sqlToggle?.addEventListener('change', () => {
        if (!sqlSection) return
        sqlSection.classList.toggle('is-hidden', !sqlToggle.checked)
      })
      printButton?.addEventListener('click', () => popup.print())
      closeButton?.addEventListener('click', () => popup.close())

      window.setTimeout(() => {
        try {
          popup.focus()
          popup.print()
        } catch {
          // User can click Print / Save PDF in the report tab manually.
        }
      }, 150)
      return true
    }
  } catch {
    // Fall back to hidden print iframe when popups are restricted.
  }

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.title = 'QURA AI PDF Report'
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  document.body.appendChild(iframe)

  const iframeDoc = iframe.contentDocument
  const iframeWin = iframe.contentWindow
  if (!iframeDoc || !iframeWin) {
    iframe.remove()
    return false
  }

  populateReportDocument(iframeDoc, options, false)

  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 500)
  }
  iframeWin.addEventListener('afterprint', cleanup, { once: true })
  window.setTimeout(cleanup, 60_000)

  try {
    iframeWin.focus()
    iframeWin.print()
    return true
  } catch {
    iframe.remove()
    return false
  }
}
