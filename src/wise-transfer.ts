import { toMinor } from './cash.ts'

const api = 'https://api.wise-sandbox.com/2026Q4/transfers/'
const invalidResponse = 'Wise Sandbox returned an invalid transfer response.'

export function normalizeWiseTransfer(value: unknown, transferId: number) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(invalidResponse)
  const row = value as Record<string, unknown>
  if (row.id !== transferId || typeof row.status !== 'string' || !/^[a-z_]{2,60}$/.test(row.status)
    || typeof row.hasActiveIssues !== 'boolean') throw new Error(invalidResponse)
  if (row.targetCurrency !== 'EUR') throw new Error('This workspace displays EUR transfers only.')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(row.targetValue))
  if (typeof row.targetValue !== 'number' || !match) throw new Error(invalidResponse)
  const targetCents = toMinor(Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')))
  if (targetCents <= 0) throw new Error(invalidResponse)
  return { id: transferId, status: row.status, targetCents, currency: 'EUR' as const, hasActiveIssues: row.hasActiveIssues }
}

export async function fetchWiseTransfer(secretKey: string, input: string, transport = fetch) {
  const id = Number(input)
  if (!/^[1-9]\d{0,15}$/.test(input) || !Number.isSafeInteger(id)) throw new Error('Enter a numeric Wise Sandbox transfer ID.')
  const key = secretKey.trim()
  if (!key || /\s/.test(key)) throw new Error('A Wise Sandbox access token is required.')
  let response: Response
  try {
    response = await transport(new URL(String(id), api), { method: 'GET', redirect: 'error',
      signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${key}` } })
  } catch {
    throw new Error('Wise Sandbox could not be reached.')
  }
  if (response.status === 404) return null
  if (response.status === 401 || response.status === 403) throw new Error(`Wise Sandbox denied transfer access (HTTP ${response.status}). Check the sandbox token.`)
  if (!response.ok) throw new Error(`Wise Sandbox transfer request failed (HTTP ${response.status}).`)
  const transfer = normalizeWiseTransfer(await response.json().catch(() => null), id)
  return { ...transfer, source: 'wise_sandbox' as const, retrievedAt: new Date().toISOString() }
}
