import { ref } from 'vue'
import * as defaultApiService from '../services/chatApi.js'
import {
  CONVERSATIONS_DEFAULT_LIMIT,
  CONVERSATION_TITLE_MAX_LENGTH,
  logChatDebug,
  logChatError,
  logChatWarn,
} from '../services/chatConfig.js'

/**
 * Deduplicate conversation list items by `conversation_id`, preserving first occurrence.
 */
function dedupConversations(list = []) {
  const seen = new Set()
  const result = []
  for (const item of list) {
    if (!item || !item.conversation_id) continue
    const key = String(item.conversation_id)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
  }
  return result
}

function isUnavailableError(err) {
  return err?.code === 'HISTORY_UNAVAILABLE' || err?.status === 503
}

/**
 * Composable managing sidebar conversation history list, cursor pagination,
 * inline rename, soft delete, and graceful 503 HISTORY_UNAVAILABLE resilience.
 */
export function useChatHistory({ apiService = defaultApiService } = {}) {
  const conversations = ref([])
  const nextCursor = ref(null)
  const hasMoreConversations = ref(false)
  const isLoadingConversations = ref(false)
  const isLoadingMoreConversations = ref(false)
  const historyError = ref(null)
  const isHistoryUnavailable = ref(false)
  const renamingConversationId = ref(null)
  const deletingConversationId = ref(null)

  let hasLoadedExtraPages = false

  function recordHistoryError(err, actionLabel) {
    const unavailable = isUnavailableError(err)
    isHistoryUnavailable.value = unavailable
    const code = err?.code || (unavailable ? 'HISTORY_UNAVAILABLE' : 'HISTORY_ERROR')
    const message = unavailable
      ? 'Riwayat percakapan sementara tidak tersedia.'
      : err?.message || 'Gagal memuat riwayat percakapan.'

    historyError.value = { code, message }

    if (unavailable) {
      logChatWarn(`History unavailable during ${actionLabel}`, {
        code,
        status: err?.status ?? 503,
        error: err?.message,
      })
    } else {
      logChatError(`History error during ${actionLabel}`, {
        code,
        status: err?.status ?? null,
        error: err?.message,
      })
    }
  }

  function clearHistoryError() {
    historyError.value = null
    isHistoryUnavailable.value = false
  }

  async function loadConversations({ silent = false } = {}) {
    if (typeof apiService?.fetchConversations !== 'function') return
    if (isLoadingConversations.value) return

    if (!silent) {
      isLoadingConversations.value = true
    }

    try {
      const data = await apiService.fetchConversations({
        limit: CONVERSATIONS_DEFAULT_LIMIT,
      })
      conversations.value = dedupConversations(data?.items || [])
      nextCursor.value = data?.next_cursor ?? null
      hasMoreConversations.value = Boolean(data?.has_more)
      hasLoadedExtraPages = false
      clearHistoryError()

      logChatDebug('Loaded conversation history', {
        count: conversations.value.length,
        has_more: hasMoreConversations.value,
      })
    } catch (err) {
      recordHistoryError(err, 'loadConversations')
    } finally {
      if (!silent) {
        isLoadingConversations.value = false
      }
    }
  }

  async function loadMoreConversations() {
    if (typeof apiService?.fetchConversations !== 'function') return
    if (
      !hasMoreConversations.value ||
      !nextCursor.value ||
      isLoadingMoreConversations.value ||
      isLoadingConversations.value
    ) {
      return
    }

    isLoadingMoreConversations.value = true
    try {
      const data = await apiService.fetchConversations({
        limit: CONVERSATIONS_DEFAULT_LIMIT,
        cursor: nextCursor.value,
      })
      const incoming = data?.items || []
      conversations.value = dedupConversations([...conversations.value, ...incoming])
      nextCursor.value = data?.next_cursor ?? null
      hasMoreConversations.value = Boolean(data?.has_more)
      hasLoadedExtraPages = true
      clearHistoryError()

      logChatDebug('Loaded more conversation history', {
        added: incoming.length,
        total: conversations.value.length,
        has_more: hasMoreConversations.value,
      })
    } catch (err) {
      recordHistoryError(err, 'loadMoreConversations')
    } finally {
      isLoadingMoreConversations.value = false
    }
  }

  async function refreshConversations({ silent = true } = {}) {
    if (typeof apiService?.fetchConversations !== 'function') return

    if (!silent) {
      isLoadingConversations.value = true
    }

    try {
      const data = await apiService.fetchConversations({
        limit: CONVERSATIONS_DEFAULT_LIMIT,
      })
      const freshItems = data?.items || []

      if (!hasLoadedExtraPages) {
        conversations.value = dedupConversations(freshItems)
        nextCursor.value = data?.next_cursor ?? null
        hasMoreConversations.value = Boolean(data?.has_more)
      } else {
        const freshIds = new Set(freshItems.map((item) => String(item.conversation_id)))
        const tailItems = conversations.value.filter(
          (item) => !freshIds.has(String(item.conversation_id)),
        )
        conversations.value = dedupConversations([...freshItems, ...tailItems])
        if (!data?.has_more && tailItems.length === 0) {
          nextCursor.value = null
          hasMoreConversations.value = false
        }
      }

      clearHistoryError()
    } catch (err) {
      recordHistoryError(err, 'refreshConversations')
    } finally {
      if (!silent) {
        isLoadingConversations.value = false
      }
    }
  }

  function upsertConversation(partialItem, { moveToTop = false } = {}) {
    if (!partialItem || !partialItem.conversation_id) return
    const targetId = String(partialItem.conversation_id)
    const idx = conversations.value.findIndex(
      (item) => String(item.conversation_id) === targetId,
    )

    if (idx !== -1) {
      const merged = {
        ...conversations.value[idx],
        ...partialItem,
        conversation_id: targetId,
      }
      if (moveToTop && idx > 0) {
        const next = conversations.value.slice()
        next.splice(idx, 1)
        next.unshift(merged)
        conversations.value = next
      } else {
        const next = conversations.value.slice()
        next[idx] = merged
        conversations.value = next
      }
      return
    }

    const nowIso = new Date().toISOString()
    const newItem = {
      conversation_id: targetId,
      title: partialItem.title || 'Percakapan Baru',
      status: partialItem.status || 'idle',
      last_message_preview: partialItem.last_message_preview ?? null,
      last_message_at: partialItem.last_message_at ?? nowIso,
      created_at: partialItem.created_at ?? nowIso,
      updated_at: partialItem.updated_at ?? nowIso,
      ...partialItem,
    }

    if (moveToTop) {
      conversations.value = [newItem, ...conversations.value]
    } else {
      conversations.value = [newItem, ...conversations.value]
    }
  }

  function removeConversationFromList(conversationId) {
    if (!conversationId) return
    const targetId = String(conversationId)
    conversations.value = conversations.value.filter(
      (item) => String(item.conversation_id) !== targetId,
    )
  }

  async function renameConversation(conversationId, rawTitle) {
    if (!conversationId) {
      const err = new Error('ID percakapan tidak ditemukan.')
      err.code = 'INVALID_PAYLOAD'
      return { ok: false, error: err }
    }

    const trimmed = typeof rawTitle === 'string' ? rawTitle.trim() : ''
    if (!trimmed || trimmed.length > CONVERSATION_TITLE_MAX_LENGTH) {
      const err = new Error(
        `Judul percakapan harus 1-${CONVERSATION_TITLE_MAX_LENGTH} karakter.`,
      )
      err.code = 'INVALID_PAYLOAD'
      return { ok: false, error: err }
    }

    if (typeof apiService?.renameConversation !== 'function') {
      const err = new Error('Layanan rename tidak tersedia.')
      err.code = 'API_UNAVAILABLE'
      return { ok: false, error: err }
    }

    renamingConversationId.value = String(conversationId)
    try {
      const data = await apiService.renameConversation(conversationId, trimmed)
      const nextTitle = data?.title ?? trimmed
      upsertConversation({
        conversation_id: conversationId,
        title: nextTitle,
        updated_at: data?.updated_at ?? new Date().toISOString(),
      })
      return {
        ok: true,
        data: {
          conversation_id: data?.conversation_id ?? conversationId,
          title: nextTitle,
          updated_at: data?.updated_at ?? null,
        },
      }
    } catch (err) {
      logChatError('Rename conversation failed', {
        conversation_id: conversationId,
        code: err?.code,
        status: err?.status,
        error: err?.message,
      })
      return { ok: false, error: err }
    } finally {
      renamingConversationId.value = null
    }
  }

  async function deleteConversation(conversationId) {
    if (!conversationId) {
      const err = new Error('ID percakapan tidak ditemukan.')
      err.code = 'INVALID_PAYLOAD'
      return { ok: false, error: err }
    }

    if (typeof apiService?.deleteConversation !== 'function') {
      const err = new Error('Layanan hapus tidak tersedia.')
      err.code = 'API_UNAVAILABLE'
      return { ok: false, error: err }
    }

    deletingConversationId.value = String(conversationId)
    try {
      const data = await apiService.deleteConversation(conversationId)
      removeConversationFromList(conversationId)
      return { ok: true, data }
    } catch (err) {
      logChatWarn('Delete conversation failed', {
        conversation_id: conversationId,
        code: err?.code,
        status: err?.status,
        error: err?.message,
      })
      return { ok: false, error: err }
    } finally {
      deletingConversationId.value = null
    }
  }

  return {
    conversations,
    nextCursor,
    hasMoreConversations,
    isLoadingConversations,
    isLoadingMoreConversations,
    historyError,
    isHistoryUnavailable,
    renamingConversationId,
    deletingConversationId,
    loadConversations,
    loadMoreConversations,
    refreshConversations,
    upsertConversation,
    removeConversationFromList,
    renameConversation,
    deleteConversation,
  }
}
