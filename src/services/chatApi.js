import {
  API_BASE_URL,
  CLIENT_TYPE,
  CLIENT_TYPE_HEADER,
  CONVERSATIONS_DEFAULT_LIMIT,
  CONVERSATION_TITLE_MAX_LENGTH,
  SYNC_DEFAULT_LIMIT,
} from './chatConfig.js'

/**
 * Map HTTP status codes to gateway error codes when backend omits explicit code.
 */
function mapHttpStatusToCode(status) {
  if (status === 400) return 'INVALID_PAYLOAD'
  if (status === 401) return 'UNAUTHORIZED'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'CONVERSATION_NOT_FOUND'
  if (status === 409) return 'CONVERSATION_BUSY'
  if (status === 503) return 'HISTORY_UNAVAILABLE'
  return `HTTP_${status}`
}

/**
 * Unwrap gateway `{ success: true, data: ... }` envelope or throw on `{ success: false }`.
 */
function unwrapApiResponse(json, fallbackMessage = 'Permintaan gagal diproses.') {
  if (json && typeof json === 'object' && json.success === false) {
    const err = new Error(json.message || json.error?.message || fallbackMessage)
    err.status = json.status || 400
    err.code = json.code || json.error?.code || 'API_ERROR'
    err.payload = json
    throw err
  }

  if (json && typeof json === 'object' && 'data' in json && json.data && typeof json.data === 'object') {
    return json.data
  }

  return json
}

/**
 * Parse error body from a failed fetch Response into an annotated Error.
 */
async function buildHttpError(response, fallbackMessage) {
  let parsed = null
  try {
    const contentType = response.headers?.get?.('content-type') || ''
    if (contentType.includes('application/json')) {
      parsed = await response.json()
    }
  } catch {
    parsed = null
  }

  const code = parsed?.code || parsed?.error?.code || mapHttpStatusToCode(response.status)
  const message =
    parsed?.message ||
    parsed?.error?.message ||
    (typeof parsed?.error === 'string' ? parsed.error : null) ||
    fallbackMessage

  const err = new Error(message)
  err.status = response.status
  err.code = code
  err.payload = parsed
  return err
}

/**
 * Parse filename from Content-Disposition header (supports RFC 5987 filename* and standard filename).
 */
export function parseContentDispositionFilename(headerValue, fallbackFilename) {
  if (!headerValue || typeof headerValue !== 'string') {
    return fallbackFilename
  }

  const utf8Match = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\n]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''))
    } catch {
      return utf8Match[1].trim().replace(/^["']|["']$/g, '')
    }
  }

  const plainMatch = headerValue.match(/filename\s*=\s*["']?([^"';\n]+)["']?/i)
  if (plainMatch?.[1]) {
    return plainMatch[1].trim()
  }

  return fallbackFilename
}

/**
 * Execute an authenticated JSON HTTP request against the gateway and unwrap `{ success, data }`.
 */
async function requestJson(
  url,
  { method = 'GET', body = undefined, fallbackMessage, fetchFn = fetch } = {},
) {
  const headers = {
    Accept: 'application/json',
    [CLIENT_TYPE_HEADER]: CLIENT_TYPE,
  }
  const init = {
    method,
    credentials: 'include',
    headers,
  }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  const response = await fetchFn(url, init)

  if (!response.ok) {
    throw await buildHttpError(
      response,
      `${fallbackMessage} (HTTP ${response.status}).`,
    )
  }

  const json = await response.json()
  return unwrapApiResponse(json, fallbackMessage)
}

/**
 * List conversation history for the sidebar (cursor-based pagination).
 */
export async function fetchConversations({
  limit = CONVERSATIONS_DEFAULT_LIMIT,
  cursor = null,
  baseUrl = API_BASE_URL,
  fetchFn = fetch,
} = {}) {
  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const params = new URLSearchParams()
  params.set('limit', String(limit))
  if (cursor) {
    params.set('cursor', String(cursor))
  }

  const url = `${cleanBase}/api/conversations?${params.toString()}`
  const data = await requestJson(url, {
    method: 'GET',
    fallbackMessage: 'Gagal memuat riwayat percakapan.',
    fetchFn,
  })

  return {
    items: Array.isArray(data?.items) ? data.items : [],
    has_more: Boolean(data?.has_more),
    next_cursor: data?.next_cursor ?? null,
  }
}

/**
 * Fallback HTTP sync when Socket.IO is disconnected or ack times out.
 */
export async function fetchConversationSync(
  conversationId,
  { afterMessageId = null, limit = SYNC_DEFAULT_LIMIT, baseUrl = API_BASE_URL, fetchFn = fetch } = {},
) {
  if (!conversationId) {
    throw new Error('conversationId is required for HTTP sync')
  }

  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const params = new URLSearchParams()
  params.set('limit', String(limit))
  if (afterMessageId) {
    params.set('after_message_id', String(afterMessageId))
  }

  const url = `${cleanBase}/api/conversations/${encodeURIComponent(conversationId)}/sync?${params.toString()}`
  return requestJson(url, {
    method: 'GET',
    fallbackMessage: 'Gagal menyinkronkan percakapan',
    fetchFn,
  })
}

/**
 * Load older messages before a given message ID (scroll-up pagination).
 */
export async function fetchOlderMessages(
  conversationId,
  { beforeMessageId, limit = SYNC_DEFAULT_LIMIT, baseUrl = API_BASE_URL, fetchFn = fetch } = {},
) {
  if (!conversationId) {
    throw new Error('conversationId is required to load older messages')
  }
  if (!beforeMessageId) {
    throw new Error('beforeMessageId is required to load older messages')
  }

  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const params = new URLSearchParams()
  params.set('before_message_id', String(beforeMessageId))
  params.set('limit', String(limit))

  const url = `${cleanBase}/api/conversations/${encodeURIComponent(conversationId)}/messages?${params.toString()}`
  const data = await requestJson(url, {
    method: 'GET',
    fallbackMessage: 'Gagal memuat pesan lebih lama',
    fetchFn,
  })

  return {
    conversation_id: data?.conversation_id ?? conversationId,
    title: data?.title ?? null,
    messages: Array.isArray(data?.messages) ? data.messages : [],
    has_more: Boolean(data?.has_more),
    next_before_message_id: data?.next_before_message_id ?? null,
  }
}

/**
 * Rename a conversation title (1-200 chars).
 */
export async function renameConversation(
  conversationId,
  title,
  { baseUrl = API_BASE_URL, fetchFn = fetch } = {},
) {
  if (!conversationId) {
    throw new Error('conversationId is required to rename conversation')
  }

  const trimmed = typeof title === 'string' ? title.trim() : ''
  if (!trimmed || trimmed.length > CONVERSATION_TITLE_MAX_LENGTH) {
    const err = new Error(
      `Judul percakapan harus diisi (maksimal ${CONVERSATION_TITLE_MAX_LENGTH} karakter).`,
    )
    err.code = 'INVALID_PAYLOAD'
    err.status = 400
    throw err
  }

  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const url = `${cleanBase}/api/conversations/${encodeURIComponent(conversationId)}`
  return requestJson(url, {
    method: 'PATCH',
    body: { title: trimmed },
    fallbackMessage: 'Gagal mengubah judul percakapan',
    fetchFn,
  })
}

/**
 * Soft-delete a conversation.
 */
export async function deleteConversation(
  conversationId,
  { baseUrl = API_BASE_URL, fetchFn = fetch } = {},
) {
  if (!conversationId) {
    throw new Error('conversationId is required to delete conversation')
  }

  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const url = `${cleanBase}/api/conversations/${encodeURIComponent(conversationId)}`
  return requestJson(url, {
    method: 'DELETE',
    fallbackMessage: 'Gagal menghapus percakapan',
    fetchFn,
  })
}

/**
 * Download an exported dataset/file via authenticated HTTP request (digio_sessionID cookie).
 */
export async function downloadChatExport(
  exportId,
  { baseUrl = API_BASE_URL, fetchFn = fetch } = {},
) {
  if (!exportId) {
    throw new Error('exportId is required')
  }

  const cleanBase = String(baseUrl || API_BASE_URL).replace(/\/+$/, '')
  const url = `${cleanBase}/api/chat/export/${encodeURIComponent(exportId)}`

  const response = await fetchFn(url, {
    method: 'GET',
    credentials: 'include',
    headers: {
      [CLIENT_TYPE_HEADER]: CLIENT_TYPE,
    },
  })

  if (!response.ok) {
    throw await buildHttpError(response, `Gagal mengunduh file export (HTTP ${response.status}).`)
  }

  const disposition = response.headers?.get?.('content-disposition') || ''
  const filename = parseContentDispositionFilename(disposition, `ulfa-export-${exportId}`)
  const blob = await response.blob()

  return { blob, filename }
}

/**
 * Trigger browser file download from a Blob and revoke the object URL cleanly.
 */
export function triggerBlobDownload(blob, filename) {
  if (!blob || typeof document === 'undefined' || typeof URL === 'undefined') return

  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename || 'export'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  setTimeout(() => {
    URL.revokeObjectURL(objectUrl)
  }, 1000)
}
