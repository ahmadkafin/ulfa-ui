/**
 * Utilities for normalizing server messages, extracting metadata, and deduplicating chat history.
 */

export function generateClientMessageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function safeParsePayload(raw) {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (typeof raw === 'object') return raw
  return null
}

export function formatTimeString(input = null) {
  const date = input ? new Date(input) : new Date()
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Defensively extract export metadata from server messages or stream payloads.
 */
export function extractExportMeta(raw) {
  if (!raw || typeof raw !== 'object') return null

  const exportObj =
    (raw.meta?.export && typeof raw.meta.export === 'object' ? raw.meta.export : null) ||
    (raw.export && typeof raw.export === 'object' ? raw.export : null)

  const exportId =
    raw.meta?.export_id ||
    raw.export_id ||
    exportObj?.export_id ||
    exportObj?.id ||
    (typeof raw.export === 'string' ? raw.export : null) ||
    null

  if (!exportId) return null

  return {
    exportId: String(exportId),
    filename: exportObj?.filename || raw.meta?.export_filename || null,
    label: exportObj?.label || raw.meta?.export_label || 'Unduh Data',
  }
}

/**
 * Defensively extract Chart.js payload from server messages or stream payloads.
 */
export function extractChartMeta(raw) {
  if (!raw || typeof raw !== 'object') return null
  return raw.meta?.chart ?? raw.chart ?? null
}

/**
 * Defensively extract nearby_assets metadata from server messages or stream payloads.
 */
export function extractNearbyAssetsMeta(raw) {
  if (!raw || typeof raw !== 'object') return null
  const candidate =
    raw.meta?.nearby_assets ??
    raw.nearby_assets ??
    raw.data?.nearby_assets ??
    raw.payload?.nearby_assets ??
    null
  if (Array.isArray(candidate) || (candidate !== null && typeof candidate === 'object')) {
    return candidate
  }
  return null
}

/**
 * Format tool execution metadata for the "Alur Proses AI" stepper.
 */
export function formatToolDescriptor(eventData = {}) {
  const rawTool = eventData.tool || eventData.tool_name || ''
  const nameField = eventData.name || ''
  const toolFallbacks = {
    generate_chart: 'Sedang menyiapkan visualisasi grafik...',
    analyze_trend: 'Sedang menganalisis tren data...',
  }

  let title =
    eventData.message ||
    toolFallbacks[rawTool] ||
    rawTool ||
    nameField ||
    'Mencari informasi...'

  const isDatabaseQuery =
    rawTool.toLowerCase().includes('query_database') ||
    nameField.toLowerCase().includes('query_database')

  const isFromStpQuery =
    rawTool.toLowerCase().includes('run_stored_procedure') ||
    nameField.toLowerCase().includes('run_stored_procedure')

  if (isDatabaseQuery || isFromStpQuery) {
    title = 'Sedang Mengambil Dari Database'
  }

  const displayTool = isDatabaseQuery ? 'Database' : rawTool

  return {
    rawTool,
    displayTool,
    title,
  }
}

/**
 * Normalize a message record from conversation_sync or real-time events into UI message shape.
 */
export function normalizeServerMessage(serverMsg) {
  if (!serverMsg || typeof serverMsg !== 'object') return null

  const role = serverMsg.role || (serverMsg.isUser ? 'user' : 'assistant')
  const isUser = role === 'user'
  const exportMeta = extractExportMeta(serverMsg)
  const chart = extractChartMeta(serverMsg)
  const nearbyAssets = extractNearbyAssetsMeta(serverMsg)
  const text = serverMsg.content ?? serverMsg.text ?? serverMsg.answer ?? ''
  const isError = Boolean(
    serverMsg.isError || serverMsg.meta?.is_error || serverMsg.status === 'error',
  )
  const status = serverMsg.status ?? (isError ? 'error' : 'completed')

  return {
    id:
      serverMsg.id ??
      serverMsg.message_id ??
      serverMsg.client_message_id ??
      `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    clientMessageId: serverMsg.client_message_id ?? serverMsg.clientMessageId ?? null,
    runId: serverMsg.run_id ?? serverMsg.runId ?? null,
    role,
    isUser,
    text: typeof text === 'string' ? text : String(text ?? ''),
    createdAt: serverMsg.created_at ?? serverMsg.createdAt ?? null,
    time: serverMsg.time || formatTimeString(serverMsg.created_at ?? serverMsg.createdAt),
    chart,
    exportId: exportMeta?.exportId ?? null,
    exportMeta,
    nearbyAssets,
    meta: serverMsg.meta ?? null,
    status,
    isStreaming: false,
    isError,
    pending: false,
    steps: Array.isArray(serverMsg.steps) ? serverMsg.steps : [],
    showSteps: typeof serverMsg.showSteps === 'boolean' ? serverMsg.showSteps : false,
  }
}

/**
 * Determine whether a message has a confirmed server ID (not an optimistic temp ID).
 */
export function isConfirmedServerMessage(msg) {
  if (!msg || msg.pending) return false
  if (!msg.id) return false
  return !String(msg.id).startsWith('temp-')
}

/**
 * Return the oldest confirmed server message ID from a chronologically ordered message array.
 */
export function getOldestConfirmedMessageId(messages = []) {
  for (let i = 0; i < messages.length; i += 1) {
    if (isConfirmedServerMessage(messages[i])) {
      return String(messages[i].id)
    }
  }
  return null
}

/**
 * Merge incoming server messages into existing UI messages without duplication.
 * Matches by `id` first, then `client_message_id` to reconcile optimistic messages.
 */
export function mergeMessages(existingMessages = [], incomingServerMessages = []) {
  const next = existingMessages.map((msg) => ({ ...msg }))

  for (const rawMsg of incomingServerMessages) {
    const incoming = normalizeServerMessage(rawMsg)
    if (!incoming) continue

    const matchIndex = next.findIndex((existing) => {
      if (existing.id && incoming.id && String(existing.id) === String(incoming.id)) {
        return true
      }
      if (
        existing.clientMessageId &&
        incoming.clientMessageId &&
        String(existing.clientMessageId) === String(incoming.clientMessageId)
      ) {
        return true
      }
      return false
    })

    if (matchIndex !== -1) {
      const prev = next[matchIndex]
      const preservedSteps =
        incoming.steps && incoming.steps.length > 0 ? incoming.steps : prev.steps || []
      const preservedShowSteps =
        incoming.steps && incoming.steps.length > 0
          ? incoming.showSteps
          : (prev.showSteps ?? false)
      const mergedMeta =
        prev.meta &&
        typeof prev.meta === 'object' &&
        incoming.meta &&
        typeof incoming.meta === 'object'
          ? { ...prev.meta, ...incoming.meta }
          : (incoming.meta ?? prev.meta ?? null)

      next[matchIndex] = {
        ...prev,
        ...incoming,
        id: incoming.id || prev.id,
        clientMessageId: incoming.clientMessageId || prev.clientMessageId,
        runId: incoming.runId ?? prev.runId ?? null,
        status: incoming.status ?? prev.status ?? 'completed',
        text: incoming.text || prev.text,
        chart: incoming.chart ?? prev.chart ?? null,
        exportId: incoming.exportId ?? prev.exportId ?? null,
        exportMeta: incoming.exportMeta ?? prev.exportMeta ?? null,
        nearbyAssets: incoming.nearbyAssets ?? prev.nearbyAssets ?? null,
        meta: mergedMeta,
        steps: preservedSteps,
        showSteps: preservedShowSteps,
        pending: false,
        isStreaming: false,
      }
    } else {
      next.push(incoming)
    }
  }

  let lastMessageId = null
  for (let i = next.length - 1; i >= 0; i -= 1) {
    if (isConfirmedServerMessage(next[i])) {
      lastMessageId = String(next[i].id)
      break
    }
  }

  return {
    messages: next,
    lastMessageId,
  }
}

/**
 * Prepend older server messages before existing UI messages without duplicating IDs.
 * Preserves chronological order of olderServerMessages.
 */
export function prependMessages(existingMessages = [], olderServerMessages = []) {
  const seenIds = new Set()
  const seenClientIds = new Set()

  for (const msg of existingMessages) {
    if (msg?.id) seenIds.add(String(msg.id))
    if (msg?.clientMessageId) seenClientIds.add(String(msg.clientMessageId))
  }

  const prepended = []
  for (const rawMsg of olderServerMessages) {
    const normalized = normalizeServerMessage(rawMsg)
    if (!normalized) continue

    const idKey = normalized.id ? String(normalized.id) : null
    const clientKey = normalized.clientMessageId ? String(normalized.clientMessageId) : null

    if ((idKey && seenIds.has(idKey)) || (clientKey && seenClientIds.has(clientKey))) {
      continue
    }

    if (idKey) seenIds.add(idKey)
    if (clientKey) seenClientIds.add(clientKey)
    prepended.push(normalized)
  }

  const combined = [...prepended, ...existingMessages]
  return {
    messages: combined,
    addedCount: prepended.length,
    oldestMessageId: getOldestConfirmedMessageId(combined),
  }
}

/**
 * Format an ISO-8601 timestamp for concise sidebar display (id-ID locale).
 */
export function formatConversationTimestamp(input) {
  if (!input) return ''
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) return ''

  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const diffDays = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86400000)

  if (diffDays === 0) {
    return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  }
  if (diffDays === 1) {
    return 'Kemarin'
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  }
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  })
}
