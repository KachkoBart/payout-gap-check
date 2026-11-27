import { parse } from 'csv-parse/sync'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fileURLToPath } from 'node:url'
import { calendarDate, timestamp } from './evidence.ts'
import type { CaseData, DocumentBox, FileView, PayoutSnapshot, Source } from './evidence.ts'
import { toMinor } from './cash.ts'
import type { BankEntry, Payout } from './cash.ts'

export const invoiceLimit = 512 * 1024
export const statementLimit = 64 * 1024
export const timezones = ['Europe/Belgrade', 'Europe/Budapest', 'Europe/London', 'Europe/Paris', 'America/New_York', 'UTC']
const pdfAssets = new URL('./../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
const assetPath = (name: string) => fileURLToPath(new URL(name, pdfAssets)).split('\\').join('/')
const aliases = {
  date: ['date', 'booking date', 'booked at', 'booked date', 'posted date', 'posting date', 'transaction date', 'value date', 'datum', 'дата'],
  amount: ['amount', 'signed amount', 'transaction amount', 'net amount', 'betrag', 'montant', 'iznos', 'сумма'],
  debit: ['debit', 'withdrawal', 'money out', 'debit amount', 'расход'],
  credit: ['credit', 'deposit', 'money in', 'credit amount', 'приход'],
  balance: ['balance', 'running balance', 'balance after', 'available balance', 'closing balance', 'saldo', 'остаток'],
  currency: ['currency', 'ccy', 'валюта'],
  description: ['description', 'memo', 'reference', 'details', 'narrative', 'payment reference', 'описание'],
  status: ['status', 'booking status', 'transaction status', 'статус'],
  transaction: ['transaction id', 'bank transaction id', 'booking id'],
  payout: ['payout id', 'payout reference', 'stripe payout id', 'stripe payout reference', 'trace id', 'end to end id', 'end to end reference'],
}
type Column = keyof typeof aliases
type CsvRow = { row: number; fields: string[] }
export type FilePayment = {
  format: 'pdf-csv'; synthetic: true; supplier: string; title: string; plannedDate: string | null
  invoiceName: string; invoiceBase64: string; statementName: string; statement: string
  addendumName?: string; addendumBase64?: string; payoutSnapshot?: PayoutSnapshot
  previousCaseId?: string; rootCaseId?: string; updatedAt?: string; sampleKey?: string
  timezone: string; dateOrder: 'DMY' | 'MDY'; columns: Partial<Record<Column, string>>
  bookedOnly?: true
  opening: { date: string; amount: string } | null
}

function text(value: unknown, label: string, max: number, fallback = '') {
  if ((value === undefined || value === '') && fallback) return fallback
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) {
    throw new Error(`${label} must contain 1–${max} characters on one line.`)
  }
  return value.trim()
}

export function readFilePayment(row: Record<string, unknown>): FilePayment {
  if (row.synthetic !== true) throw new Error('Confirm that every document is synthetic.')
  const { name: invoiceName, base64: invoiceBase64 } = readPdf(row.invoiceName, row.invoiceBase64)
  const addendum = row.addendumName || row.addendumBase64 ? readPdf(row.addendumName, row.addendumBase64) : null
  const statementName = text(row.statementName, 'CSV filename', 130)
  if (!/\.csv$/i.test(statementName)) throw new Error('Choose a CSV bank statement.')
  const statement = row.statement
  if (typeof statement !== 'string' || !statement.trim() || Buffer.byteLength(statement) > statementLimit || /[\0\uFFFD]/.test(statement)) {
    throw new Error('Choose a UTF-8 CSV statement up to 64 KB.')
  }
  const timezone = typeof row.timezone === 'string' ? row.timezone : 'Europe/Belgrade'
  if (!timezones.includes(timezone)) throw new Error('Choose one of the supported time zones.')
  const dateOrder = row.dateOrder === 'MDY' ? 'MDY' : 'DMY'
  const columns: FilePayment['columns'] = {}
  const mapping = row.columns as Record<string, unknown> | undefined
  for (const name of Object.keys(aliases) as Column[]) {
    if (mapping?.[name]) columns[name] = text(mapping[name], `${name} header`, 100)
  }
  const opening = row.opening as Record<string, unknown> | undefined
  return {
    format: 'pdf-csv', synthetic: true, supplier: text(row.supplier, 'Supplier', 80, 'Uploaded invoice'),
    title: text(row.title, 'Payment title', 100, invoiceName.slice(0, -4).slice(0, 100)),
    plannedDate: row.plannedDate ? calendarDate(row.plannedDate, 'planned date') : null,
    invoiceName, invoiceBase64, statementName, statement, timezone, dateOrder, columns,
    ...(row.bookedOnly === true ? { bookedOnly: true as const } : {}),
    ...(addendum ? { addendumName: addendum.name, addendumBase64: addendum.base64 } : {}),
    ...(row.payoutSnapshot ? { payoutSnapshot: readPayoutSnapshot(row.payoutSnapshot as PayoutSnapshot) } : {}),
    opening: opening?.date || opening?.amount ? {
      date: calendarDate(opening.date, 'opening balance date'), amount: text(opening.amount, 'Opening balance', 40),
    } : null,
  }
}

function readPdf(inputName: unknown, content: unknown) {
  const name = text(inputName, 'PDF filename', 130)
  const base64 = text(content, 'PDF document', Math.ceil(invoiceLimit / 3) * 4)
  if (!/\.pdf$/i.test(name) || !/^[a-z\d+/]+={0,2}$/i.test(base64) ||
    !Buffer.from(base64, 'base64').subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new Error('Choose a readable PDF file.')
  }
  return { name, base64 }
}

const reference = /^[a-z\d_.:/-]{1,128}$/i
const payoutStatuses = new Set<Payout['status']>(['pending', 'in_transit', 'paid', 'failed', 'canceled'])
export function readPayoutSnapshot(snapshot: PayoutSnapshot): PayoutSnapshot {
  if (!['stripe_sandbox', 'saved_stripe_sandbox', 'square_sandbox', 'square_fixture', 'gocardless_sandbox', 'gocardless_fixture',
    'synthetic_fixture'].includes(snapshot.source) ||
    typeof snapshot.retrievedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.retrievedAt)) ||
    !Array.isArray(snapshot.payouts) || snapshot.payouts.length !== 1) {
    throw new Error('Select one payout from a dated test snapshot.')
  }
  const square = snapshot.source === 'square_sandbox' || snapshot.source === 'square_fixture'
  const goCardless = snapshot.source === 'gocardless_sandbox' || snapshot.source === 'gocardless_fixture'
  const allowedId = square ? /^sq_[a-z\d_-]{1,67}$/i : goCardless ? /^gc_PO[A-Z0-9]{1,64}$/ : /^po_[a-z\d_-]{1,67}$/i
  const payouts = snapshot.payouts.map(item => {
    if (!item || typeof item.id !== 'string' || !allowedId.test(item.id) ||
      !Number.isSafeInteger(item.amount) || !payoutStatuses.has(item.status)) throw new Error('Invalid test payout record.')
    return {
      id: item.id, amount: item.amount, status: item.status,
      arrival_date: item.arrival_date === null ? null : calendarDate(item.arrival_date, 'payout arrival date'),
      ...(typeof item.bankReference === 'string' && reference.test(item.bankReference) ? { bankReference: item.bankReference } : {}),
      ...(typeof item.failureCode === 'string' && reference.test(item.failureCode) ? { failureCode: item.failureCode } : {}),
    }
  })
  return { source: snapshot.source, retrievedAt: new Date(snapshot.retrievedAt).toISOString(), payouts }
}

function combinedBox(rects: DocumentBox[]): DocumentBox {
  const left = Math.min(...rects.map(box => box.left))
  const top = Math.min(...rects.map(box => box.top))
  const right = Math.max(...rects.map(box => box.left + box.width))
  const bottom = Math.max(...rects.map(box => box.top + box.height))
  return { left, top, width: right - left, height: bottom - top }
}

async function extractInvoice(pdf: Uint8Array, addendum = false) {
  const task = getDocument({ data: pdf, disableFontFace: true, useSystemFonts: false,
    standardFontDataUrl: assetPath('standard_fonts/'),
    cMapUrl: assetPath('cmaps/'),
  })
  try {
    const document = await task.promise
    if (document.numPages > 8) throw new Error('Upload an invoice with at most eight pages.')
    const sources: Source[] = []
    const citations: FileView['invoice']['citations'] = []
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const lines: { y: number; parts: { x: number; text: string; box: DocumentBox }[] }[] = []
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue
        const [a, b, c, d, x, y] = item.transform as [number, number, number, number, number, number]
        const style = content.styles[item.fontName]
        const ascent = style?.ascent ?? 0.8
        const descent = style?.descent ?? -0.2
        const scale = Math.hypot(a, b) || 1
        const dx = item.width * a / scale
        const dy = item.width * b / scale
        const points = [ascent, descent].flatMap(offset => [0, 1].map(end =>
          viewport.convertToViewportPoint(x + end * dx + offset * c, y + end * dy + offset * d)))
        const left = Math.min(...points.map(point => point[0]))
        const top = Math.min(...points.map(point => point[1]))
        const box = { left: left / viewport.width, top: top / viewport.height,
          width: (Math.max(...points.map(point => point[0])) - left) / viewport.width,
          height: (Math.max(...points.map(point => point[1])) - top) / viewport.height }
        const part = { x, text: item.str.trim(), box }
        const previous = lines.find(line => Math.abs(line.y - y) < 1.5)
        if (previous) previous.parts.push(part)
        else lines.push({ y, parts: [part] })
      }
      lines.sort((a, b) => b.y - a.y).forEach(({ parts }, index) => {
        const line = parts.sort((a, b) => a.x - b.x).map(part => part.text).join(' ').replace(/\s+/g, ' ').trim()
        const id = `${addendum ? 'ADD' : 'PDF'}-P${number}-L${index + 1}`
        sources.push({ id, file: addendum ? 'addendum.pdf' : 'invoice.pdf', text: line })
        citations.push({ id, page: number, box: combinedBox(parts.map(part => part.box)) })
      })
    }
    if (!sources.length) throw new Error('This PDF has no selectable text. Export a text PDF from your invoicing app.')
    if (sources.length > 140 || sources.some(source => source.text.length > 500)) throw new Error('The invoice has too much text for one payment.')
    return { sources, pages: document.numPages, citations }
  } catch (error) {
    if (error instanceof Error && ['PasswordException', 'InvalidPDFException'].includes(error.name)) {
      throw new Error('Choose a valid PDF invoice without a password.')
    }
    throw error
  } finally {
    await task.destroy()
  }
}

function csvRows(contents: string): CsvRow[] {
  let best: CsvRow[] = []
  for (const delimiter of [',', ';', '\t']) {
    try {
      // The sync overload models columns, but omits the wrapper returned by the info option.
      const entries = parse(contents, {
        bom: true, trim: true, delimiter, skip_empty_lines: true, info: true, max_record_size: 4096,
      }) as unknown as { record: string[]; info: { lines: number } }[]
      if ((entries[0]?.record.length ?? 0) > (best[0]?.fields.length ?? 1)) {
        best = entries.map(({ record, info }) => ({ row: info.lines, fields: record }))
      }
    } catch { /* Try the next supported delimiter. */ }
  }
  if (best.length < 2) throw new Error('The CSV needs a header and at least one transaction. Check delimiters and quoting.')
  if (best.length > 81) throw new Error('Use a statement extract with at most 80 rows.')
  return best
}

export function localTimestamp(date: string, time: string, zone: string, label = 'Bank date'): string {
  const local = `${date}T${time}`
  const nominal = Date.parse(timestamp(`${local}Z`, label))
  const formatter = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
  const offsetAt = (instant: number) => formatter.formatToParts(new Date(instant))
    .find(part => part.type === 'timeZoneName')!.value.slice(3) || '+00:00'
  const dayMs = 24 * 60 * 60 * 1000
  // Sample both sides of a transition, then validate each offset at its candidate instant.
  const offsets = new Set([nominal - dayMs, nominal, nominal + dayMs].map(offsetAt))
  const candidates = [...offsets].filter(offset => {
    const instant = Date.parse(local + offset)
    return Number.isFinite(instant) && offsetAt(instant) === offset
  })
  if (candidates.length === 0) throw new Error(`${label} does not exist in ${zone}. Check the date, time and time zone.`)
  if (candidates.length > 1) throw new Error(`${label} is ambiguous in ${zone}. Confirm the exact time before continuing.`)
  return timestamp(local + candidates[0], label, zone)
}

function bankStamp(raw: string, order: FilePayment['dateOrder'], zone: string) {
  const match = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4})(?:[ T]([0-2]\d:[0-5]\d)(?::([0-5]\d))?(Z|[+-]\d{2}:\d{2})?)?$/.exec(raw)
  if (!match) throw new Error('Use a supported date such as 2026-11-26 or 26/11/2026.')
  let date = match[1]
  if (!/^\d{4}-/.test(date)) {
    const [first, second, year] = date.split(/[/.\-]/)
    const [day, month] = order === 'DMY' ? [first, second] : [second, first]
    date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  }
  calendarDate(date, 'bank date')
  const time = match[2] ? `${match[2]}:${match[3] ?? '00'}` : '23:59:59'
  return match[4] ? timestamp(`${date}T${time}${match[4]}`, 'bank date', zone) : localTimestamp(date, time, zone)
}

export function euroCents(raw: string): number {
  const sign = /^\(.*\)$/.test(raw.trim()) ? -1 : 1
  const value = raw.trim().replace(/EUR|€/gi, '').replace(/^[\s(]+|[\s)]+$/g, '').replace(/[ \u00a0\u202f]/g, '')
  if (!/^[+-]?(?:\d+|\d{1,3}(?:[,.]\d{3})+)(?:[,.]\d{1,2})?$/.test(value)) {
    throw new Error('Use EUR amounts such as 1850.00 or 1.850,00.')
  }
  const decimal = /[,.](\d{1,2})$/.exec(value)
  const whole = (decimal ? value.slice(0, decimal.index) : value).replace(/[,.]/g, '')
  return toMinor(sign * (Number(whole) * 100 + (whole.startsWith('-') ? -1 : 1) * Number((decimal?.[1] ?? '').padEnd(2, '0'))))
}

const headerKey = (name: string) => name.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')

function parseStatement(payment: FilePayment, allowLegacyStatusless: boolean) {
  const [header, ...rows] = csvRows(payment.statement)
  const headers = header.fields.map(headerKey)
  if (headers.some(name => !name) || new Set(headers).size !== headers.length) throw new Error('Use unique, non-empty CSV column names.')
  function column(name: Column) {
    const override = payment.columns[name]
    const index = override ? headers.indexOf(headerKey(override)) : headers.findIndex(value => aliases[name].includes(value))
    if (override && index < 0) throw new Error(`The CSV column “${override}” was not found.`)
    return index
  }
  const date = column('date'), amount = column('amount'), debit = column('debit'), credit = column('credit')
  const balance = column('balance'), currency = column('currency'), status = column('status')
  const description = column('description')
  const payout = column('payout')
  const transaction = column('transaction')
  if (date < 0 || (amount < 0 && (debit < 0 || credit < 0))) {
    throw new Error('Could not find transaction date and amount. Set the exact CSV headers under Statement options.')
  }
  const requiresBookedOnlyConfirmation = status < 0 && payment.bookedOnly !== true
  if (requiresBookedOnlyConfirmation && !allowLegacyStatusless) {
    throw new Error('Map the Status column or confirm that the export contains only booked transactions.')
  }
  const bookedRows = new Map<string, number>()
  const records = rows.map(({ fields, row }) => {
    try {
      if (currency >= 0 && !/^EUR$/i.test(fields[currency])) throw new Error('Only EUR statements are supported.')
      let movement = amount >= 0 ? euroCents(fields[amount]) : 0
      if (amount < 0) {
        const debitAmount = fields[debit] ? Math.abs(euroCents(fields[debit])) : 0
        const creditAmount = fields[credit] ? Math.abs(euroCents(fields[credit])) : 0
        if (debitAmount && creditAmount) throw new Error('A row contains both a debit and a credit.')
        movement = creditAmount - debitAmount
      }
      const state = status < 0 ? 'booked' : fields[status].toLowerCase()
      if (!['booked', 'posted', 'completed', 'settled', 'pending', 'processing', 'authorised', 'authorized'].includes(state)) {
        throw new Error('Unrecognized booking status.')
      }
      const id = `CSV-R${row}`
      const entry: BankEntry = {
        id, bookedAt: bankStamp(fields[date], payment.dateOrder, payment.timezone), amountCents: movement,
        status: ['booked', 'posted', 'completed', 'settled'].includes(state) ? 'booked' : 'pending',
        payoutId: fields[payout] && reference.test(fields[payout]) ? fields[payout] : null,
      }
      if (entry.status === 'booked') {
        const transactionId = fields[transaction]?.trim()
        const key = transactionId ? `id:${transactionId}` : `row:${JSON.stringify(fields)}`
        const first = bookedRows.get(key)
        if (first !== undefined) throw new Error(transactionId
          ? `Booked rows ${first} and ${row} repeat a bank transaction ID. Export the statement again.`
          : `Booked rows ${first} and ${row} are indistinguishable. Export them with distinct transaction IDs.`)
        bookedRows.set(key, row)
      }
      const rawFields = [date, amount, debit, credit, balance, status, description, currency, payout].filter(index => index >= 0)
      const text = [...new Set(rawFields)].map(index => `${header.fields[index]}: ${fields[index]}`).join(' | ')
      return { entry, source: { id, file: 'statement.csv', text },
        balance: fields[balance] ? euroCents(fields[balance]) : null }
    } catch (error) {
      throw new Error(`CSV row ${row}. ${error instanceof Error ? error.message : error}`)
    }
  }).sort((a, b) => Date.parse(a.entry.bookedAt) - Date.parse(b.entry.bookedAt))
  const booked = records.filter(record => record.entry.status === 'booked')
  if (!booked.length) throw new Error('The statement has no booked transactions.')
  const anchor = booked.findIndex(record => record.balance !== null)
  if (!payment.opening && anchor < 0) throw new Error('No running balance found. Map its header or enter an opening balance under Statement options.')
  const observed = booked.at(-1)!.entry.bookedAt
  const start = Date.parse(booked[0].entry.bookedAt)
  let at: string
  let availableCents: number
  let balanceSource: Source
  if (payment.opening) {
    at = localTimestamp(payment.opening.date, '23:59:59', payment.timezone, 'Opening balance date')
    availableCents = euroCents(payment.opening.amount)
    balanceSource = { id: 'BANK-OPENING', file: 'statement.csv', text: `Opening balance entered by user: ${payment.opening.amount} EUR at close on ${payment.opening.date}.` }
  } else {
    const base = booked[anchor]
    at = new Date(start - 1000).toISOString().replace('.000Z', 'Z')
    availableCents = booked.slice(0, anchor + 1).reduce((value, { entry }) => toMinor(value - entry.amountCents), base.balance!)
    balanceSource = { id: 'BANK-OPENING', file: 'statement.csv', text: `Opening balance derived from ${base.source.id} and the booked movements through that row. ${base.source.text}` }
  }
  if (Date.parse(at) > Date.parse(observed)) throw new Error('The opening date is after the statement’s last booked transaction.')
  let running = availableCents
  for (const record of booked) {
    if (Date.parse(record.entry.bookedAt) <= Date.parse(at)) continue
    running = toMinor(running + record.entry.amountCents)
    if (record.balance !== null && running !== record.balance) {
      throw new Error(`Running balance disagrees with booked amounts at ${record.source.id}. Check row order and whether the balance is available cash.`)
    }
  }
  const statusById = new Map(records.map(({ entry }) => [entry.id, entry.status]))
  return {
    bank: { snapshot: { id: balanceSource.id, at, availableCents }, entries: records.map(record => record.entry) },
    sources: [balanceSource, ...records.map(record => record.source)], asOf: observed,
    table: {
      columns: header.fields,
      ...(requiresBookedOnlyConfirmation ? { requiresBookedOnlyConfirmation: true as const } : {}),
      rows: rows.map(({ row, fields }) => {
        const id = `CSV-R${row}`
        return { id, cells: fields, status: statusById.get(id)! }
      }),
      opening: { note: balanceSource.text, rowId: payment.opening ? null : booked[anchor].source.id },
    },
  }
}

export async function parseFilePayment(payment: FilePayment, caseId: string,
  { allowLegacyStatusless = false }: { allowLegacyStatusless?: boolean } = {},
): Promise<CaseData> {
  const statement = parseStatement(payment, allowLegacyStatusless)
  const pdf = Buffer.from(payment.invoiceBase64, 'base64')
  const { sources: supplier, pages, citations } = await extractInvoice(Uint8Array.from(pdf))
  if (!supplier.some(line => /\bEUR\b|€/i.test(line.text))) throw new Error('The invoice must explicitly use EUR.')
  const addendum = payment.addendumBase64 ? Buffer.from(payment.addendumBase64, 'base64') : undefined
  const extra = addendum ? await extractInvoice(Uint8Array.from(addendum), true) : undefined
  if (extra) supplier.push(...extra.sources)
  const payoutSnapshot = payment.payoutSnapshot
  const payouts = payoutSnapshot?.payouts ?? []
  const payoutSources = payouts.map(item => ({ id: item.id, file: 'processor.json',
    text: JSON.stringify({ object: 'payout', ...item, currency: 'EUR', source: payoutSnapshot!.source, retrievedAt: payoutSnapshot!.retrievedAt }, null, 2) }))
  const sources = new Map([...supplier, ...statement.sources, ...payoutSources].map(source => [source.id, source]))
  return {
    meta: { caseId, shop: 'Document workspace', currency: 'EUR', timezone: payment.timezone, asOf: statement.asOf, synthetic: true },
    bank: statement.bank, processor: { payouts, reserves: [] }, supplier, sources, payoutSnapshot,
    files: { invoiceName: payment.invoiceName, statementName: payment.statementName, addendumName: payment.addendumName, dateOrder: payment.dateOrder },
    fileView: { pdf, addendum, index: { invoice: { pages, citations }, statement: statement.table,
      ...(extra ? { addendum: { pages: extra.pages, citations: extra.citations } } : {}) } },
  }
}
