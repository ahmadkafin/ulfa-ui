import { computed, ref } from 'vue'
import * as defaultApiService from '../services/chatApi.js'
import {
  CLIENT_TYPE,
  CONVERSATION_STORAGE_KEY,
  SYNC_DEFAULT_LIMIT,
  logChatDebug,
  logChatError,
  logChatWarn,
} from '../services/chatConfig.js'
import { createChatSocket } from '../services/chatSocket.js'
import {
  extractChartMeta,
  extractExportMeta,
  extractNearbyAssetsMeta,
  formatTimeString,
  formatToolDescriptor,
  generateClientMessageId,
  getOldestConfirmedMessageId,
  mergeMessages,
  prependMessages,
  safeParsePayload,
} from '../utils/chatMessageMapper.js'
import { useChatHistory } from './useChatHistory.js'

const AI_STREAM_TOKEN_TYPES = new Set(['token', 'chunk', 'delta', 'content', 'message'])
const AI_STREAM_METADATA_TYPES = new Set(['nearby_assets', 'metadata', 'meta'])

function extractStreamTokenChunk(payload, eventType) {
  const candidates = [
    payload.content,
    payload.token,
    payload.delta,
    payload.text,
    eventType === 'message' ? payload.message : null,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate
    }
  }
  return ''
}

function getSafeStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage
  }
  return null
}

function readStoredConversationId(storage) {
  try {
    return storage?.getItem?.(CONVERSATION_STORAGE_KEY) || null
  } catch {
    return null
  }
}

function writeStoredConversationId(storage, value) {
  try {
    if (!storage) return
    if (value) {
      storage.setItem(CONVERSATION_STORAGE_KEY, value)
    } else {
      storage.removeItem(CONVERSATION_STORAGE_KEY)
    }
  } catch {
    // Ignore storage quota/security errors
  }
}

function mapErrorNotification(code, fallbackMessage) {
  switch (code) {
    case 'CONVERSATION_BUSY':
      return {
        type: 'warning',
        code,
        message:
          fallbackMessage ||
          'Jawaban sebelumnya masih diproses oleh Ulfa. Menyinkronkan progres aktif...',
      }
    case 'CONVERSATION_NOT_FOUND':
      return {
        type: 'info',
        code,
        message:
          fallbackMessage ||
          'Sesi percakapan sebelumnya tidak ditemukan di server. Anda dapat memulai chat baru.',
      }
    case 'HISTORY_UNAVAILABLE':
      return {
        type: 'warning',
        code,
        message:
          fallbackMessage || 'Riwayat percakapan sementara tidak tersedia. Anda tetap dapat chat baru.',
      }
    case 'FORBIDDEN':
      return {
        type: 'error',
        code,
        message: fallbackMessage || 'Akses ke percakapan ini ditolak.',
      }
    case 'UNAUTHORIZED':
      return {
        type: 'error',
        code,
        message:
          fallbackMessage || 'Sesi login Anda telah habis. Silakan muat ulang atau login kembali.',
      }
    default:
      return {
        type: 'error',
        code: code || 'CHAT_ERROR',
        message: fallbackMessage || 'Terjadi kesalahan saat memproses percakapan.',
      }
  }
}

/**
 * Composable managing conversation persistence, Socket.IO room sync, HTTP fallback,
 * streaming state, and lifecycle listeners for Ulfa Chatbot.
 */
export function useChatConversation(options = {}) {
  const storage = getSafeStorage(options.storage)
  const windowObj =
    options.windowObj !== undefined
      ? options.windowObj
      : typeof window !== 'undefined'
        ? window
        : null
  const documentObj =
    options.documentObj !== undefined
      ? options.documentObj
      : typeof document !== 'undefined'
        ? document
        : null
  const apiService = options.apiService || defaultApiService

  // Core persisted & synchronized conversation state
  const conversationId = ref(readStoredConversationId(storage))
  const conversationTitle = ref('')
  const lastMessageId = ref(null)
  const activeRunId = ref(null)
  const lastSeq = ref(-1)
  const streamingText = ref('')
  const statusMessage = ref('')
  const conversationStatus = ref('idle') // idle | processing | streaming | completed | error
  const connectionStatus = ref('connecting') // connected | connecting | reconnecting | syncing | disconnected
  const isSyncing = ref(false)
  const isLoadingConversation = ref(false)
  const messages = ref([])
  const hasMoreMessages = ref(false)
  const nextBeforeMessageId = ref(null)
  const isLoadingOlderMessages = ref(false)

  // Sidebar chat history composable
  const history = useChatHistory({ apiService })

  // Active streaming UI helpers (Tool Stepper + Hybrid Progress Bar)
  const activeSteps = ref([])
  const showActiveSteps = ref(true)
  const hasFirstToken = ref(false)
  const progressValue = ref(0)
  const progressMax = ref(0)
  const progressLabel = ref('')
  const activeStreamStartTime = ref('')
  const activeNearbyAssets = ref(null)

  // Notification banner & tracking for dismissed run errors
  const notification = ref(null)
  const dismissedRunErrorId = ref(null)

  let progressTimer = null
  let isInitialized = false
  let syncInFlightPromise = null
  let pendingSyncTrigger = null
  let pendingSyncOptions = {}
  let currentWaitingClientMsgId = null
  let conversationGeneration = 0

  const socketService =
    options.socketService ||
    createChatSocket({
      getConversationId: () => conversationId.value,
    })

  const isConnected = computed(
    () => connectionStatus.value === 'connected' || connectionStatus.value === 'syncing',
  )

  const isInputLocked = computed(
    () =>
      conversationStatus.value === 'processing' ||
      conversationStatus.value === 'streaming' ||
      Boolean(activeRunId.value),
  )

  const isTyping = isInputLocked

  const streamingMessage = computed(() => {
    if (!isInputLocked.value) return null
    return {
      id: activeRunId.value ? `stream-${activeRunId.value}` : 'stream-pending',
      isUser: false,
      text: streamingText.value,
      isStreaming: true,
      isError: false,
      hasFirstToken: hasFirstToken.value,
      progress: Math.round(progressValue.value),
      progressLabel: statusMessage.value || progressLabel.value || 'Memahami pertanyaan...',
      steps: activeSteps.value,
      showSteps: showActiveSteps.value,
      chart: null,
      exportId: null,
      exportMeta: null,
      time: activeStreamStartTime.value || formatTimeString(),
    }
  })

  function logContext(extra = {}) {
    return {
      conversation_id: conversationId.value,
      socket_id: socketService.getSocketId(),
      run_id: activeRunId.value,
      seq: lastSeq.value >= 0 ? lastSeq.value : null,
      ...extra,
    }
  }

  function setConversationId(nextId) {
    const normalized = nextId ? String(nextId) : null
    conversationId.value = normalized
    writeStoredConversationId(storage, normalized)
    socketService.updateAuth(normalized)
  }

  function setNotification(nextNotification) {
    if (!nextNotification) {
      notification.value = null
      return
    }
    notification.value = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...nextNotification,
    }
  }

  function dismissNotification() {
    if (notification.value?.runId) {
      dismissedRunErrorId.value = notification.value.runId
    }
    notification.value = null
  }

  function clearProgressTimer() {
    if (progressTimer) {
      clearInterval(progressTimer)
      progressTimer = null
    }
  }

  function startProgressPhase(minPercent, maxPercent, label) {
    if (hasFirstToken.value) return

    progressValue.value = Math.max(progressValue.value, minPercent)
    progressMax.value = Math.max(progressValue.value, Math.min(maxPercent, 99))
    if (label) {
      progressLabel.value = label
    }

    if (!progressTimer) {
      progressTimer = setInterval(() => {
        if (hasFirstToken.value || !isInputLocked.value) {
          clearProgressTimer()
          return
        }
        if (progressValue.value < progressMax.value) {
          const remaining = progressMax.value - progressValue.value
          const increment = Math.max(0.5, remaining * 0.12)
          progressValue.value = Math.min(progressMax.value, progressValue.value + increment)
        }
      }, 300)
    }
  }

  function completeWaitingProgress() {
    clearProgressTimer()
    hasFirstToken.value = true
    progressValue.value = 100
  }

  function resetActiveRunState() {
    clearProgressTimer()
    activeRunId.value = null
    lastSeq.value = -1
    streamingText.value = ''
    statusMessage.value = ''
    activeSteps.value = []
    showActiveSteps.value = true
    hasFirstToken.value = false
    progressValue.value = 0
    progressMax.value = 0
    progressLabel.value = ''
    activeStreamStartTime.value = ''
    activeNearbyAssets.value = null
    currentWaitingClientMsgId = null
  }

  function resetLocalConversationState() {
    resetActiveRunState()
    conversationTitle.value = ''
    messages.value = []
    lastMessageId.value = null
    hasMoreMessages.value = false
    nextBeforeMessageId.value = null
    isLoadingOlderMessages.value = false
    isLoadingConversation.value = false
    conversationStatus.value = 'idle'
    dismissedRunErrorId.value = null
  }

  function setActiveStepsShow(show) {
    showActiveSteps.value = show
  }

  function finalizeSteps(status = 'success') {
    return activeSteps.value.map((step) => ({
      ...step,
      status: step.status === 'running' ? status : step.status,
    }))
  }

  function ensureRunningToolStep(toolName, desc) {
    if (!toolName && !desc) return
    const { rawTool, displayTool, title } = formatToolDescriptor({
      tool: toolName,
      message: desc,
    })

    const alreadyActive = activeSteps.value.some(
      (step) =>
        step.status === 'running' &&
        ((rawTool && step.rawTool === rawTool) || step.title === title),
    )
    if (alreadyActive) return

    activeSteps.value.push({
      id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      tool: displayTool,
      rawTool,
      status: 'running',
      time: formatTimeString(),
    })
  }

  function removeOptimisticMessageByClientId(clientMessageId) {
    if (!clientMessageId) return
    messages.value = messages.value.filter(
      (msg) => !(msg.pending && msg.clientMessageId === clientMessageId),
    )
  }

  function handleConversationError(rawPayload) {
    const payload = safeParsePayload(rawPayload) || {}
    const code = payload.code || payload.error?.code || 'CHAT_ERROR'
    const message =
      payload.message ||
      payload.error?.message ||
      (typeof payload.error === 'string' ? payload.error : null)

    logChatWarn('conversation_error', logContext({ code, message }))

    if (code === 'CONVERSATION_BUSY') {
      if (currentWaitingClientMsgId) {
        removeOptimisticMessageByClientId(currentWaitingClientMsgId)
        currentWaitingClientMsgId = null
      }
      setNotification(mapErrorNotification(code, message))
      if (conversationId.value) {
        syncConversation('conversation_busy')
      }
      return
    }

    if (code === 'CONVERSATION_NOT_FOUND') {
      const missingId = conversationId.value
      setConversationId(null)
      resetActiveRunState()
      conversationTitle.value = ''
      hasMoreMessages.value = false
      nextBeforeMessageId.value = null
      if (missingId) {
        history.removeConversationFromList(missingId)
      }
      conversationStatus.value = messages.value.length > 0 ? 'completed' : 'idle'
      setNotification(mapErrorNotification(code, message))
      return
    }

    if (code === 'FORBIDDEN' || code === 'UNAUTHORIZED') {
      resetActiveRunState()
      conversationStatus.value = 'error'
      setNotification(mapErrorNotification(code, message))
      return
    }

    resetActiveRunState()
    conversationStatus.value = 'error'
    setNotification(mapErrorNotification(code, message))
  }

  /**
   * Apply a conversation_sync payload (from socket event, join ack, or HTTP fallback).
   */
  function applyConversationSync(rawPayload, { isFullSync = false } = {}) {
    const parsed = safeParsePayload(rawPayload)
    if (!parsed) return
    const payload =
      parsed.data && typeof parsed.data === 'object' && !('conversation_id' in parsed)
        ? parsed.data
        : parsed

    if (
      payload.conversation_id &&
      conversationId.value &&
      payload.conversation_id !== conversationId.value
    ) {
      logChatDebug('Ignoring stale conversation_sync for different conversation', {
        ...logContext(),
        payload_conversation_id: payload.conversation_id,
      })
      return
    }

    if (payload.conversation_id && !conversationId.value) {
      setConversationId(payload.conversation_id)
    }

    const hadMessagesBefore = messages.value.length > 0

    if (typeof payload.title === 'string') {
      conversationTitle.value = payload.title
    }

    if (Array.isArray(payload.messages) && payload.messages.length > 0) {
      const merged = mergeMessages(messages.value, payload.messages)
      messages.value = merged.messages
      if (merged.lastMessageId) {
        lastMessageId.value = merged.lastMessageId
      }
      if (!nextBeforeMessageId.value || isFullSync) {
        nextBeforeMessageId.value = getOldestConfirmedMessageId(messages.value)
      }
    }

    if (
      typeof payload.has_more_messages === 'boolean' &&
      (isFullSync || !hadMessagesBefore || payload.has_more_messages === true)
    ) {
      hasMoreMessages.value = payload.has_more_messages
    }

    if (payload.conversation_id) {
      const existsInSidebar = history.conversations.value.some(
        (item) => String(item.conversation_id) === String(payload.conversation_id),
      )
      if (existsInSidebar) {
        history.upsertConversation({
          conversation_id: payload.conversation_id,
          ...(typeof payload.title === 'string' && payload.title ? { title: payload.title } : {}),
          ...(payload.status ? { status: payload.status } : {}),
        })
      }
    }

    if (payload.active_run) {
      const run = payload.active_run
      const isSameRun = activeRunId.value && activeRunId.value === run.run_id
      activeRunId.value = run.run_id
      lastSeq.value = typeof run.last_seq === 'number' ? run.last_seq : -1
      streamingText.value = run.partial_text ?? ''
      activeNearbyAssets.value =
        extractNearbyAssetsMeta(run) ?? (isSameRun ? activeNearbyAssets.value : null)
      statusMessage.value =
        run.current_status_message ?? payload.current_status_message ?? statusMessage.value ?? ''
      conversationStatus.value =
        run.status || (streamingText.value ? 'streaming' : 'processing')

      if (!activeStreamStartTime.value) {
        activeStreamStartTime.value = formatTimeString()
      }

      if (streamingText.value) {
        completeWaitingProgress()
      } else {
        if (!isSameRun) {
          hasFirstToken.value = false
        }
        if (run.last_tool) {
          ensureRunningToolStep(run.last_tool, statusMessage.value)
          startProgressPhase(35, 78, statusMessage.value || 'Memproses data...')
        } else {
          startProgressPhase(10, 45, statusMessage.value || 'Memahami pertanyaan...')
        }
      }

      logChatDebug(
        'Applied conversation_sync with active_run',
        logContext({
          messages_count: messages.value.length,
          partial_length: streamingText.value.length,
        }),
      )
      return
    }

    // No active_run -> clear any temporary streaming state
    resetActiveRunState()
    conversationStatus.value = payload.status || (messages.value.length > 0 ? 'completed' : 'idle')

    const lastRun = payload.last_run
    const isErrorRun =
      payload.status === 'error' ||
      lastRun?.status === 'error' ||
      lastRun?.status === 'interrupted'

    if (isErrorRun && lastRun?.error) {
      const errorRunId = lastRun.run_id || 'last-run-error'
      if (dismissedRunErrorId.value !== errorRunId) {
        const errCode = lastRun.error?.code || (lastRun.status === 'interrupted' ? 'INTERRUPTED' : 'RUN_ERROR')
        const rawErrMsg =
          typeof lastRun.error === 'string'
            ? lastRun.error
            : lastRun.error?.message || lastRun.error?.detail
        const prefix =
          lastRun.status === 'interrupted'
            ? 'Pemrosesan terputus sebelum selesai'
            : 'Gagal memproses permintaan'
        setNotification({
          type: 'error',
          code: errCode,
          runId: errorRunId,
          message: rawErrMsg ? `${prefix}: ${rawErrMsg}` : `${prefix}.`,
        })
      }
    }

    logChatDebug(
      'Applied conversation_sync (no active_run)',
      logContext({
        status: conversationStatus.value,
        messages_count: messages.value.length,
      }),
    )
  }

  async function syncViaHttp(trigger, { isFullSync = false } = {}) {
    const targetId = conversationId.value
    const gen = conversationGeneration
    if (!targetId) return
    logChatDebug('Falling back to HTTP conversation sync', logContext({ trigger }))
    try {
      const data = await apiService.fetchConversationSync(targetId, {
        afterMessageId: isFullSync ? null : lastMessageId.value,
        limit: SYNC_DEFAULT_LIMIT,
      })
      if (gen !== conversationGeneration || conversationId.value !== targetId) {
        return
      }
      applyConversationSync(data, { isFullSync })
    } catch (err) {
      if (gen !== conversationGeneration || conversationId.value !== targetId) {
        return
      }
      logChatError(
        'HTTP sync failed',
        logContext({ trigger, code: err?.code, status: err?.status, error: err?.message }),
      )
      if (
        err?.code === 'CONVERSATION_NOT_FOUND' ||
        err?.code === 'FORBIDDEN' ||
        err?.code === 'UNAUTHORIZED'
      ) {
        handleConversationError({ code: err.code, message: err.message })
      } else if (err?.code === 'HISTORY_UNAVAILABLE' || err?.status === 503) {
        setNotification(mapErrorNotification('HISTORY_UNAVAILABLE', err?.message))
      }
    }
  }

  async function performSync(trigger, { isFullSync = false } = {}) {
    const targetId = conversationId.value
    const gen = conversationGeneration
    if (!targetId) return

    isSyncing.value = true
    if (socketService.isConnected()) {
      connectionStatus.value = 'syncing'
    }

    try {
      if (socketService.isConnected()) {
        const joinPayload = {
          conversation_id: targetId,
          after_message_id: isFullSync ? null : lastMessageId.value || null,
          limit: SYNC_DEFAULT_LIMIT,
        }
        logChatDebug('Emitting join_conversation', logContext({ trigger, ...joinPayload }))

        const ack = await socketService.emitWithAck('join_conversation', joinPayload)

        if (gen !== conversationGeneration || conversationId.value !== targetId) {
          return
        }

        if (ack?.error || ack?.ok === false || ack?.code) {
          if (
            ack.code === 'CONVERSATION_NOT_FOUND' ||
            ack.code === 'FORBIDDEN' ||
            ack.code === 'UNAUTHORIZED' ||
            ack.error
          ) {
            handleConversationError(ack)
            return
          }
        }

        if (ack?.timedOut || ack?.disconnected) {
          await syncViaHttp(`${trigger}_ack_fallback`, { isFullSync })
          return
        }

        const syncData = ack?.data || ack
        if (
          syncData &&
          (Array.isArray(syncData.messages) || 'active_run' in syncData || syncData.status)
        ) {
          applyConversationSync(syncData, { isFullSync })
        }
      } else {
        await syncViaHttp(trigger, { isFullSync })
      }
    } finally {
      if (gen === conversationGeneration) {
        isSyncing.value = false
        if (socketService.isConnected()) {
          connectionStatus.value = 'connected'
        } else if (connectionStatus.value === 'syncing') {
          connectionStatus.value = 'disconnected'
        }
      }
    }
  }

  async function syncConversation(trigger = 'manual', syncOptions = {}) {
    if (!conversationId.value) return
    if (syncInFlightPromise) {
      pendingSyncTrigger = trigger
      pendingSyncOptions = syncOptions
      return syncInFlightPromise
    }

    syncInFlightPromise = (async () => {
      await performSync(trigger, syncOptions)
      while (pendingSyncTrigger) {
        const nextTrigger = pendingSyncTrigger
        const nextOptions = pendingSyncOptions
        pendingSyncTrigger = null
        pendingSyncOptions = {}
        await performSync(nextTrigger, nextOptions)
      }
    })().finally(() => {
      syncInFlightPromise = null
    })

    return syncInFlightPromise
  }

  function handleMessageAccepted(rawPayload, fallbackClientMsgId = null) {
    const payload = safeParsePayload(rawPayload)
    if (!payload) return

    if (payload.error || payload.ok === false || payload.code) {
      handleConversationError(payload)
      return
    }

    const previousConvId = conversationId.value
    if (payload.conversation_id) {
      setConversationId(payload.conversation_id)
    }

    if (payload.run_id) {
      if (activeRunId.value !== payload.run_id) {
        lastSeq.value = -1
      }
      activeRunId.value = payload.run_id
    }

    const clientMsgId = payload.client_message_id || fallbackClientMsgId
    let acceptedUserText = null
    if (clientMsgId) {
      const target = messages.value.find((m) => m.clientMessageId === clientMsgId)
      if (target) {
        acceptedUserText = target.text
        if (payload.user_message_id) {
          target.id = String(payload.user_message_id)
          lastMessageId.value = String(payload.user_message_id)
        }
        target.pending = false
      }
    }

    currentWaitingClientMsgId = null

    if (payload.conversation_id) {
      const convIdStr = String(payload.conversation_id)
      const existsInSidebar = history.conversations.value.some(
        (item) => String(item.conversation_id) === convIdStr,
      )
      const isNewConversation = !previousConvId || !existsInSidebar

      if (isNewConversation) {
        const previewText = acceptedUserText || 'Percakapan Baru'
        const autoTitle =
          previewText.length > 80 ? `${previewText.slice(0, 77)}...` : previewText
        if (!conversationTitle.value) {
          conversationTitle.value = autoTitle
        }
        history.upsertConversation(
          {
            conversation_id: convIdStr,
            title: conversationTitle.value || autoTitle,
            status: 'processing',
            last_message_preview: previewText,
            last_message_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { moveToTop: true },
        )
        history.refreshConversations({ silent: true })
      } else {
        history.upsertConversation(
          {
            conversation_id: convIdStr,
            status: 'processing',
            ...(acceptedUserText ? { last_message_preview: acceptedUserText } : {}),
            last_message_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { moveToTop: true },
        )
      }
    }

    logChatDebug(
      'Message accepted by gateway',
      logContext({
        run_id: payload.run_id ?? activeRunId.value,
        user_message_id: payload.user_message_id ?? null,
        client_message_id: clientMsgId ?? null,
      }),
    )
  }

  /**
   * Validate conversation_id, run_id, and sequence ordering for room events.
   * Returns true if the event should be ignored.
   */
  function shouldIgnoreRoomEvent(payload, eventName) {
    if (!payload || typeof payload !== 'object') return true

    if (
      payload.conversation_id &&
      conversationId.value &&
      payload.conversation_id !== conversationId.value
    ) {
      logChatDebug(`Ignored ${eventName}: mismatched conversation_id`, {
        ...logContext(),
        event_conversation_id: payload.conversation_id,
      })
      return true
    }

    if (payload.conversation_id && !conversationId.value) {
      setConversationId(payload.conversation_id)
    }

    if (payload.run_id) {
      if (activeRunId.value && payload.run_id !== activeRunId.value) {
        logChatDebug(`Ignored ${eventName}: mismatched run_id`, {
          ...logContext(),
          event_run_id: payload.run_id,
        })
        return true
      }
      if (!activeRunId.value) {
        activeRunId.value = payload.run_id
        lastSeq.value = -1
      }
    }

    if (typeof payload.seq === 'number') {
      if (lastSeq.value >= 0 && payload.seq <= lastSeq.value) {
        logChatDebug(`Ignored duplicate/stale ${eventName} by seq`, {
          ...logContext({ seq: payload.seq }),
          last_seq: lastSeq.value,
        })
        return true
      }
      lastSeq.value = payload.seq
    }

    return false
  }

  function handleStatusEvent(rawPayload) {
    const payload = safeParsePayload(rawPayload)
    if (shouldIgnoreRoomEvent(payload, 'status')) return

    const nextStatusMsg = payload.message || payload.status_message || payload.status || ''
    if (nextStatusMsg) {
      statusMessage.value = nextStatusMsg
    }

    if (!isInputLocked.value && payload.run_id) {
      conversationStatus.value = 'processing'
      if (!activeStreamStartTime.value) {
        activeStreamStartTime.value = formatTimeString()
      }
    }

    if (!hasFirstToken.value && nextStatusMsg) {
      startProgressPhase(15, 50, nextStatusMsg)
    }

    logChatDebug('status event', logContext({ status_message: statusMessage.value }))
  }

  function commitPermanentAssistantMessage({
    messageId,
    text,
    chart = null,
    exportMeta = null,
    nearbyAssets = null,
    meta = null,
    steps = [],
    isError = false,
  }) {
    const finalId = messageId ? String(messageId) : `assistant-${Date.now()}`
    const merged = mergeMessages(messages.value, [
      {
        id: finalId,
        role: 'assistant',
        content: text,
        created_at: new Date().toISOString(),
        meta: {
          ...(meta && typeof meta === 'object' ? meta : {}),
          ...(chart ? { chart } : {}),
          ...(exportMeta?.exportId ? { export_id: exportMeta.exportId } : {}),
          ...(nearbyAssets !== null && nearbyAssets !== undefined
            ? { nearby_assets: nearbyAssets }
            : {}),
        },
        chart,
        export_id: exportMeta?.exportId ?? null,
        nearby_assets: nearbyAssets,
        steps,
        showSteps: steps.length > 0 ? showActiveSteps.value : false,
        isError,
      },
    ])

    messages.value = merged.messages
    if (merged.lastMessageId) {
      lastMessageId.value = merged.lastMessageId
    }
  }

  function handleAiStream(rawPayload) {
    const payload = safeParsePayload(rawPayload)
    if (shouldIgnoreRoomEvent(payload, 'ai_stream')) return

    const eventType = payload.type

    if (AI_STREAM_TOKEN_TYPES.has(eventType)) {
      const chunk = extractStreamTokenChunk(payload, eventType)
      if (chunk) {
        completeWaitingProgress()
        conversationStatus.value = 'streaming'
        streamingText.value += chunk
      }
      return
    }

    if (AI_STREAM_METADATA_TYPES.has(eventType)) {
      const extractedAssets = extractNearbyAssetsMeta(payload)
      if (extractedAssets !== null) {
        activeNearbyAssets.value = extractedAssets
      }
      logChatDebug(
        'ai_stream metadata',
        logContext({
          metadata_type: eventType,
          has_nearby_assets: extractedAssets !== null,
        }),
      )
      return
    }

    if (eventType === 'status') {
      const msg = payload.message || payload.status_message || ''
      if (msg) {
        statusMessage.value = msg
        startProgressPhase(20, 60, msg)
      }
      return
    }

    if (eventType === 'tool_start') {
      const { rawTool, displayTool, title } = formatToolDescriptor(payload)
      statusMessage.value = title
      conversationStatus.value = 'processing'

      // Remove temporary synthesis step if a new tool begins
      activeSteps.value = activeSteps.value.filter((s) => !s.isSynthesis)
      activeSteps.value.push({
        id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        tool: displayTool,
        rawTool,
        status: 'running',
        time: formatTimeString(),
      })

      const toolStepsCount = activeSteps.value.filter((s) => !s.isSynthesis).length
      if (toolStepsCount <= 1) {
        startProgressPhase(30, 68, title)
      } else {
        const minP = Math.min(55 + (toolStepsCount - 2) * 10, 75)
        const maxP = Math.min(68 + (toolStepsCount - 1) * 6, 82)
        startProgressPhase(minP, maxP, title)
      }

      logChatDebug('tool_start', logContext({ tool: rawTool }))
      return
    }

    if (eventType === 'tool_end') {
      const toolName = payload.tool || payload.tool_name || ''
      const step =
        activeSteps.value
          .slice()
          .reverse()
          .find(
            (s) =>
              (s.rawTool === toolName || s.tool === toolName || !s.tool) && s.status === 'running',
          ) ||
        activeSteps.value
          .slice()
          .reverse()
          .find((s) => s.status === 'running')

      if (step) {
        step.status = payload.status === 'error' ? 'error' : 'success'
      }

      activeSteps.value.push({
        id: `step-synth-${Date.now()}`,
        title: 'Menyusun balasan',
        tool: '',
        isSynthesis: true,
        status: 'running',
        time: formatTimeString(),
      })

      statusMessage.value = 'Menyusun jawaban...'
      startProgressPhase(72, 95, 'Menyusun jawaban...')
      logChatDebug('tool_end', logContext({ tool: toolName, status: payload.status }))
      return
    }

    if (eventType === 'done') {
      completeWaitingProgress()
      const finalSteps = finalizeSteps('success')
      const finalAnswer = payload.answer ?? payload.full_content ?? streamingText.value ?? ''
      const chart = extractChartMeta(payload)
      const exportMeta = extractExportMeta(payload)
      const nearbyAssets = extractNearbyAssetsMeta(payload) ?? activeNearbyAssets.value

      commitPermanentAssistantMessage({
        messageId: payload.message_id || payload.id,
        text: finalAnswer,
        chart,
        exportMeta,
        nearbyAssets,
        meta: payload.meta ?? null,
        steps: finalSteps,
      })

      logChatDebug(
        'ai_stream done',
        logContext({
          message_id: payload.message_id ?? null,
          export_id: exportMeta?.exportId ?? null,
        }),
      )

      resetActiveRunState()
      conversationStatus.value = 'completed'
      if (conversationId.value) {
        history.upsertConversation(
          {
            conversation_id: conversationId.value,
            status: 'completed',
            last_message_preview: finalAnswer,
            last_message_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { moveToTop: true },
        )
        history.refreshConversations({ silent: true })
      }
      return
    }

    if (eventType === 'error') {
      const errMsg =
        payload.message || payload.detail || payload.error || 'Gagal memproses permintaan.'
      logChatError('ai_stream error', logContext({ code: payload.code, error: errMsg }))

      resetActiveRunState()
      conversationStatus.value = 'error'
      setNotification(mapErrorNotification(payload.code, errMsg))
      return
    }

    // Legacy compatibility if gateway sends ChatResponse inside ai_stream without `type`
    if (!eventType && ('answer' in payload || ('success' in payload && 'chart' in payload))) {
      handleReceiveMessage(payload)
    }
  }

  function handleReceiveMessage(rawPayload) {
    const payload = safeParsePayload(rawPayload)
    if (shouldIgnoreRoomEvent(payload, 'receive_message')) return

    if (payload.error || payload.success === false) {
      const errMsg =
        (typeof payload.error === 'string' ? payload.error : payload.error?.message) ||
        payload.message ||
        'Gagal memproses permintaan.'
      logChatError('receive_message error', logContext({ code: payload.code, error: errMsg }))
      resetActiveRunState()
      conversationStatus.value = 'error'
      setNotification(mapErrorNotification(payload.code, errMsg))
      return
    }

    completeWaitingProgress()
    const finalSteps = finalizeSteps('success')
    const chart = extractChartMeta(payload)
    const exportMeta = extractExportMeta(payload)
    const nearbyAssets = extractNearbyAssetsMeta(payload) ?? activeNearbyAssets.value

    const finalAnswerText = payload.answer ?? payload.content ?? streamingText.value ?? ''
    commitPermanentAssistantMessage({
      messageId: payload.message_id || payload.id,
      text: finalAnswerText,
      chart,
      exportMeta,
      nearbyAssets,
      meta: payload.meta ?? null,
      steps: finalSteps,
    })

    logChatDebug(
      'receive_message committed',
      logContext({
        message_id: payload.message_id ?? null,
        export_id: exportMeta?.exportId ?? null,
      }),
    )

    resetActiveRunState()
    conversationStatus.value = 'completed'
    if (conversationId.value) {
      history.upsertConversation(
        {
          conversation_id: conversationId.value,
          status: 'completed',
          last_message_preview: finalAnswerText,
          last_message_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { moveToTop: true },
      )
      history.refreshConversations({ silent: true })
    }
  }

  /**
   * Send a user message via `user_ask` with client_message_id idempotency.
   * Returns true if message was accepted for sending (so UI input can clear), false otherwise.
   */
  function sendMessage(rawQuestion) {
    const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : ''
    if (!question || isInputLocked.value) return false

    if (!socketService.isConnected()) {
      setNotification({
        type: 'warning',
        code: 'OFFLINE',
        message: 'Koneksi ke server sedang terputus. Mencoba menghubungkan ulang...',
      })
      socketService.connect()
      return false
    }

    setNotification(null)
    dismissedRunErrorId.value = null

    const clientMessageId = generateClientMessageId()
    const nowTime = formatTimeString()

    messages.value = [
      ...messages.value,
      {
        id: `temp-${clientMessageId}`,
        clientMessageId,
        role: 'user',
        isUser: true,
        text: question,
        createdAt: new Date().toISOString(),
        time: nowTime,
        chart: null,
        exportId: null,
        exportMeta: null,
        nearbyAssets: null,
        meta: { client_type: CLIENT_TYPE },
        isStreaming: false,
        isError: false,
        pending: true,
        steps: [],
        showSteps: false,
      },
    ]

    activeRunId.value = null
    lastSeq.value = -1
    streamingText.value = ''
    statusMessage.value = 'Memahami pertanyaan...'
    conversationStatus.value = 'processing'
    activeSteps.value = []
    showActiveSteps.value = true
    hasFirstToken.value = false
    progressValue.value = 0
    progressMax.value = 0
    activeStreamStartTime.value = nowTime
    currentWaitingClientMsgId = clientMessageId
    startProgressPhase(5, 25, 'Memahami pertanyaan...')

    const emitPayload = {
      conversation_id: conversationId.value || undefined,
      question,
      client_message_id: clientMessageId,
      client_type: CLIENT_TYPE,
    }

    logChatDebug('Emitting user_ask', logContext({ client_message_id: clientMessageId }))
    socketService.emit('user_ask', emitPayload, (ack) => {
      if (ack) {
        handleMessageAccepted(ack, clientMessageId)
      }
    })

    return true
  }

  /**
   * Start a brand new conversation: leave the room on gateway, clear storage & local state.
   */
  function startNewChat() {
    const oldConversationId = conversationId.value
    logChatDebug('Starting new chat', logContext({ leaving_conversation_id: oldConversationId }))

    conversationGeneration += 1
    syncInFlightPromise = null
    pendingSyncTrigger = null
    pendingSyncOptions = {}

    if (oldConversationId && socketService.isConnected()) {
      socketService.emit('leave_conversation', { conversation_id: oldConversationId })
    }

    setConversationId(null)
    resetLocalConversationState()
    setNotification(null)
  }

  /**
   * Select an existing conversation from sidebar history and synchronize messages + active run.
   */
  async function selectConversation(targetConversationId) {
    if (!targetConversationId) return
    const normalizedTarget = String(targetConversationId)
    if (normalizedTarget === conversationId.value && messages.value.length > 0) {
      return
    }

    const oldConversationId = conversationId.value
    logChatDebug(
      'Selecting conversation from history',
      logContext({ leaving_conversation_id: oldConversationId, target_conversation_id: normalizedTarget }),
    )

    conversationGeneration += 1
    const gen = conversationGeneration
    syncInFlightPromise = null
    pendingSyncTrigger = null
    pendingSyncOptions = {}

    if (oldConversationId && oldConversationId !== normalizedTarget && socketService.isConnected()) {
      socketService.emit('leave_conversation', { conversation_id: oldConversationId })
    }

    resetLocalConversationState()
    setNotification(null)
    setConversationId(normalizedTarget)

    const sidebarMatch = history.conversations.value.find(
      (item) => String(item.conversation_id) === normalizedTarget,
    )
    if (sidebarMatch?.title) {
      conversationTitle.value = sidebarMatch.title
    }

    isLoadingConversation.value = true
    try {
      await syncConversation('select_conversation', { isFullSync: true })
    } finally {
      if (gen === conversationGeneration) {
        isLoadingConversation.value = false
      }
    }
  }

  /**
   * Load older messages before the oldest currently loaded message (scroll-up pagination).
   */
  async function loadOlderMessages() {
    const targetId = conversationId.value
    if (
      !targetId ||
      !hasMoreMessages.value ||
      isLoadingOlderMessages.value ||
      typeof apiService?.fetchOlderMessages !== 'function'
    ) {
      return
    }

    const beforeMessageId =
      nextBeforeMessageId.value || getOldestConfirmedMessageId(messages.value)
    if (!beforeMessageId) {
      hasMoreMessages.value = false
      return
    }

    const gen = conversationGeneration
    isLoadingOlderMessages.value = true
    try {
      const data = await apiService.fetchOlderMessages(targetId, {
        beforeMessageId,
        limit: SYNC_DEFAULT_LIMIT,
      })

      if (gen !== conversationGeneration || conversationId.value !== targetId) {
        return
      }

      if (typeof data?.title === 'string' && data.title && !conversationTitle.value) {
        conversationTitle.value = data.title
      }

      const prepended = prependMessages(messages.value, data?.messages || [])
      messages.value = prepended.messages
      hasMoreMessages.value = Boolean(data?.has_more)
      nextBeforeMessageId.value = data?.next_before_message_id ?? prepended.oldestMessageId

      logChatDebug(
        'Loaded older messages',
        logContext({
          added: prepended.addedCount,
          has_more: hasMoreMessages.value,
          next_before_message_id: nextBeforeMessageId.value,
        }),
      )
    } catch (err) {
      if (gen !== conversationGeneration || conversationId.value !== targetId) {
        return
      }
      logChatWarn(
        'Failed to load older messages',
        logContext({ code: err?.code, status: err?.status, error: err?.message }),
      )
      setNotification(mapErrorNotification(err?.code, err?.message))
    } finally {
      if (gen === conversationGeneration) {
        isLoadingOlderMessages.value = false
      }
    }
  }

  /**
   * Rename a conversation and keep active chat header synchronized.
   */
  async function renameConversationById(targetConversationId, newTitle) {
    const result = await history.renameConversation(targetConversationId, newTitle)
    if (result.ok) {
      if (String(targetConversationId) === conversationId.value) {
        conversationTitle.value = result.data.title
      }
      return result
    }

    const err = result.error
    if (err?.code === 'CONVERSATION_NOT_FOUND') {
      history.removeConversationFromList(targetConversationId)
    }
    setNotification(mapErrorNotification(err?.code, err?.message))
    return result
  }

  /**
   * Soft-delete a conversation; reset to New Chat if the deleted conversation is active.
   */
  async function deleteConversationById(targetConversationId) {
    const result = await history.deleteConversation(targetConversationId)
    if (result.ok) {
      if (String(targetConversationId) === conversationId.value) {
        startNewChat()
      }
      return result
    }

    const err = result.error
    if (err?.code === 'CONVERSATION_BUSY') {
      setNotification({
        type: 'warning',
        code: 'CONVERSATION_BUSY',
        message:
          err?.message ||
          'Percakapan masih memproses jawaban. Tunggu hingga selesai sebelum menghapus.',
      })
    } else if (err?.code === 'CONVERSATION_NOT_FOUND') {
      history.removeConversationFromList(targetConversationId)
      if (String(targetConversationId) === conversationId.value) {
        startNewChat()
      }
    } else {
      setNotification(mapErrorNotification(err?.code, err?.message))
    }
    return result
  }

  // Socket & browser event handlers (stored as stable references for proper cleanup)
  function onSocketConnect() {
    logChatDebug('Socket connected', logContext())
    connectionStatus.value = 'connected'
    if (notification.value?.code === 'OFFLINE') {
      setNotification(null)
    }
    if (conversationId.value) {
      syncConversation('socket_connect')
    }
  }

  function onSocketDisconnect(reason) {
    // IMPORTANT: Never reset conversation state on disconnect!
    logChatWarn('Socket disconnected (preserving conversation state)', logContext({ reason }))
    connectionStatus.value = 'disconnected'
  }

  function onSocketConnectError(error) {
    logChatError(
      'Socket connect_error (preserving conversation state)',
      logContext({ error: error?.message || String(error) }),
    )
    connectionStatus.value = 'disconnected'
    if (conversationId.value && messages.value.length === 0) {
      syncViaHttp('connect_error_fallback')
    }
  }

  function onSocketReconnectAttempt(attempt) {
    logChatDebug('Socket reconnect_attempt', logContext({ attempt }))
    connectionStatus.value = 'reconnecting'
    socketService.updateAuth(conversationId.value)
  }

  function onConversationSync(payload) {
    applyConversationSync(payload)
  }

  function onMessageAccepted(payload) {
    handleMessageAccepted(payload)
  }

  function onVisibilityChange() {
    if (!documentObj || documentObj.visibilityState !== 'visible') {
      return
    }
    logChatDebug('Tab became visible', logContext())
    if (!conversationId.value) return

    if (socketService.isConnected()) {
      syncConversation('visibilitychange')
    } else {
      socketService.connect()
      syncViaHttp('visibilitychange_offline')
    }
  }

  function onWindowOnline() {
    logChatDebug('Browser back online', logContext())
    if (!conversationId.value) return

    if (socketService.isConnected()) {
      syncConversation('online')
    } else {
      socketService.connect()
      syncViaHttp('online_offline')
    }
  }

  function onStorageChange(event) {
    if (!event || event.key !== CONVERSATION_STORAGE_KEY) return
    const nextId = event.newValue || null
    if (nextId === conversationId.value) return

    const oldId = conversationId.value
    logChatDebug(
      'Cross-tab storage conversation_id changed',
      logContext({ old_id: oldId, next_id: nextId }),
    )

    conversationGeneration += 1
    syncInFlightPromise = null
    pendingSyncTrigger = null
    pendingSyncOptions = {}

    if (oldId && socketService.isConnected()) {
      socketService.emit('leave_conversation', { conversation_id: oldId })
    }

    resetLocalConversationState()
    setNotification(null)
    conversationId.value = nextId
    socketService.updateAuth(nextId)

    if (nextId) {
      syncConversation('storage_sync', { isFullSync: true })
    }
  }

  function init() {
    if (isInitialized) return
    isInitialized = true

    socketService.updateAuth(conversationId.value)

    socketService.on('connect', onSocketConnect)
    socketService.on('disconnect', onSocketDisconnect)
    socketService.on('connect_error', onSocketConnectError)
    socketService.onManager('reconnect_attempt', onSocketReconnectAttempt)

    socketService.on('conversation_sync', onConversationSync)
    socketService.on('message_accepted', onMessageAccepted)
    socketService.on('status', handleStatusEvent)
    socketService.on('ai_stream', handleAiStream)
    socketService.on('receive_message', handleReceiveMessage)
    socketService.on('ai_response', handleReceiveMessage)
    socketService.on('conversation_error', handleConversationError)

    documentObj?.addEventListener?.('visibilitychange', onVisibilityChange)
    windowObj?.addEventListener?.('online', onWindowOnline)
    windowObj?.addEventListener?.('storage', onStorageChange)

    history.loadConversations()

    if (socketService.isConnected()) {
      connectionStatus.value = 'connected'
      if (conversationId.value) {
        syncConversation('init_already_connected', { isFullSync: true })
      }
    } else if (conversationId.value) {
      // Optimistically fetch history via HTTP while socket finishes handshake
      syncViaHttp('init_prefetch', { isFullSync: true })
    }
  }

  function dispose() {
    clearProgressTimer()
    if (!isInitialized) return
    isInitialized = false

    socketService.off('connect', onSocketConnect)
    socketService.off('disconnect', onSocketDisconnect)
    socketService.off('connect_error', onSocketConnectError)
    socketService.offManager('reconnect_attempt', onSocketReconnectAttempt)

    socketService.off('conversation_sync', onConversationSync)
    socketService.off('message_accepted', onMessageAccepted)
    socketService.off('status', handleStatusEvent)
    socketService.off('ai_stream', handleAiStream)
    socketService.off('receive_message', handleReceiveMessage)
    socketService.off('ai_response', handleReceiveMessage)
    socketService.off('conversation_error', handleConversationError)

    documentObj?.removeEventListener?.('visibilitychange', onVisibilityChange)
    windowObj?.removeEventListener?.('online', onWindowOnline)
    windowObj?.removeEventListener?.('storage', onStorageChange)

    socketService.disconnect()
  }

  return {
    // State
    conversationId,
    activeConversationId: conversationId,
    conversationTitle,
    lastMessageId,
    activeRunId,
    lastSeq,
    streamingText,
    statusMessage,
    conversationStatus,
    connectionStatus,
    isConnected,
    isSyncing,
    isLoadingConversation,
    isTyping,
    isInputLocked,
    messages,
    hasMoreMessages,
    nextBeforeMessageId,
    isLoadingOlderMessages,
    streamingMessage,
    activeSteps,
    showActiveSteps,
    notification,

    // History state
    conversations: history.conversations,
    nextCursor: history.nextCursor,
    hasMoreConversations: history.hasMoreConversations,
    isLoadingConversations: history.isLoadingConversations,
    isLoadingMoreConversations: history.isLoadingMoreConversations,
    historyError: history.historyError,
    isHistoryUnavailable: history.isHistoryUnavailable,
    renamingConversationId: history.renamingConversationId,
    deletingConversationId: history.deletingConversationId,

    // Actions
    init,
    dispose,
    sendMessage,
    startNewChat,
    selectConversation,
    loadOlderMessages,
    loadConversations: history.loadConversations,
    loadMoreConversations: history.loadMoreConversations,
    refreshConversations: history.refreshConversations,
    renameConversationById,
    deleteConversationById,
    syncConversation,
    dismissNotification,
    setNotification,
    setActiveStepsShow,

    // Exposed for targeted testing & diagnostics
    applyConversationSync,
    handleAiStream,
    handleReceiveMessage,
    handleStatusEvent,
    handleConversationError,
    handleMessageAccepted,
    socketService,
  }
}
