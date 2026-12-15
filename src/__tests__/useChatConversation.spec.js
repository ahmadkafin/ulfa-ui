import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CONVERSATION_STORAGE_KEY } from '../services/chatConfig.js'
import { createChatSocket } from '../services/chatSocket.js'
import { useChatConversation } from '../composables/useChatConversation.js'

function createMockSocketService(initialConnected = true) {
  const listeners = new Map()
  const managerListeners = new Map()
  let connected = initialConnected
  let socketId = 'sock-123'
  let lastAuthConversationId = null

  const emit = vi.fn((event, payload, ack) => {
    if (typeof ack === 'function' && ackResponder) {
      ackResponder(event, payload, ack)
    }
  })

  let ackResponder = null

  return {
    setAckResponder(fn) {
      ackResponder = fn
    },
    setConnected(val) {
      connected = val
    },
    setSocketId(id) {
      socketId = id
    },
    trigger(event, payload) {
      const set = listeners.get(event)
      if (!set) return
      for (const handler of set) {
        handler(payload)
      }
    },
    triggerManager(event, payload) {
      const set = managerListeners.get(event)
      if (!set) return
      for (const handler of set) {
        handler(payload)
      }
    },
    getListenerCount(event) {
      return listeners.get(event)?.size ?? 0
    },
    getManagerListenerCount(event) {
      return managerListeners.get(event)?.size ?? 0
    },
    getLastAuthConversationId() {
      return lastAuthConversationId
    },
    updateAuth: vi.fn((convId) => {
      lastAuthConversationId = convId || null
    }),
    on: vi.fn((event, handler) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(handler)
    }),
    off: vi.fn((event, handler) => {
      listeners.get(event)?.delete(handler)
    }),
    onManager: vi.fn((event, handler) => {
      if (!managerListeners.has(event)) managerListeners.set(event, new Set())
      managerListeners.get(event).add(handler)
    }),
    offManager: vi.fn((event, handler) => {
      managerListeners.get(event)?.delete(handler)
    }),
    emit,
    emitWithAck: vi.fn((event, payload) => {
      if (!connected) return Promise.resolve({ disconnected: true })
      return new Promise((resolve) => {
        if (ackResponder) {
          ackResponder(event, payload, resolve)
        } else {
          resolve({ ok: true })
        }
      })
    }),
    connect: vi.fn(() => {
      connected = true
    }),
    disconnect: vi.fn(() => {
      connected = false
    }),
    isConnected: () => connected,
    getSocketId: () => socketId,
  }
}

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial))
  return {
    getItem: vi.fn((k) => (store.has(k) ? store.get(k) : null)),
    setItem: vi.fn((k, v) => {
      store.set(k, String(v))
    }),
    removeItem: vi.fn((k) => {
      store.delete(k)
    }),
  }
}

function createMockEventTarget() {
  const listeners = new Map()
  return {
    visibilityState: 'visible',
    addEventListener: vi.fn((type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    }),
    removeEventListener: vi.fn((type, fn) => {
      listeners.get(type)?.delete(fn)
    }),
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn(event)
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

describe('createChatSocket', () => {
  it('configures Socket.IO withCredentials, /ulfa_chatbot/socket.io path, and dynamic auth payload', () => {
    let capturedUrl = null
    let capturedOpts = null
    const fakeRawSocket = {
      connected: false,
      id: 'raw-1',
      auth: { conversation_id: 'conv-initial' },
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      io: { on: vi.fn(), off: vi.fn() },
    }
    const fakeIoFactory = vi.fn((url, opts) => {
      capturedUrl = url
      capturedOpts = opts
      return fakeRawSocket
    })

    let activeConvId = 'conv-initial'
    const chatSocket = createChatSocket({
      url: 'https://digio.pgn.co.id',
      path: '/ulfa_chatbot/socket.io',
      getConversationId: () => activeConvId,
      ioFactory: fakeIoFactory,
    })

    expect(capturedUrl).toBe('https://digio.pgn.co.id')
    expect(capturedOpts.path).toBe('/ulfa_chatbot/socket.io')
    expect(capturedOpts.withCredentials).toBe(true)

    const authCb = vi.fn()
    capturedOpts.auth(authCb)
    expect(authCb).toHaveBeenCalledWith({ conversation_id: 'conv-initial', client_type: 'web' })

    activeConvId = null
    const authCbEmpty = vi.fn()
    capturedOpts.auth(authCbEmpty)
    expect(authCbEmpty).toHaveBeenCalledWith({ client_type: 'web' })

    chatSocket.updateAuth('conv-updated')
    expect(fakeRawSocket.auth).toEqual({
      conversation_id: 'conv-updated',
      client_type: 'web',
    })

    chatSocket.updateAuth(null)
    expect(fakeRawSocket.auth).toEqual({ client_type: 'web' })
  })
})

function createDefaultApiService(overrides = {}) {
  return {
    fetchConversations: vi.fn().mockResolvedValue({
      items: [],
      has_more: false,
      next_cursor: null,
    }),
    fetchConversationSync: vi.fn(),
    fetchOlderMessages: vi.fn(),
    renameConversation: vi.fn(),
    deleteConversation: vi.fn(),
    ...overrides,
  }
}

describe('useChatConversation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('persists conversationId, preserves state across disconnect and hidden tab, and syncs across tabs via storage event', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-saved-1' })
    const windowObj = createMockEventTarget()
    const documentObj = createMockEventTarget()
    const apiService = { fetchConversationSync: vi.fn() }

    socketService.setAckResponder((event, payload, ack) => {
      if (event === 'join_conversation') {
        ack({
          conversation_id: payload.conversation_id,
          status: 'streaming',
          current_status_message: 'Menyusun jawaban...',
          active_run: {
            run_id: 'run-1',
            mode: 'stream',
            status: 'streaming',
            current_status_message: 'Menyusun jawaban...',
            partial_text: 'Sebagian teks',
            last_seq: 3,
            last_tool: null,
          },
          last_run: null,
          messages: [
            { id: 'msg-1', role: 'user', content: 'Halo', created_at: '2026-12-09T01:00:00Z' },
          ],
          has_more_messages: false,
        })
      }
    })

    const chat = useChatConversation({ socketService, storage, windowObj, documentObj, apiService })
    chat.init()
    await vi.runAllTimersAsync()

    expect(chat.conversationId.value).toBe('conv-saved-1')
    expect(chat.messages.value).toHaveLength(1)
    expect(chat.activeRunId.value).toBe('run-1')
    expect(chat.lastSeq.value).toBe(3)
    expect(chat.streamingText.value).toBe('Sebagian teks')
    expect(chat.isInputLocked.value).toBe(true)

    // Disconnect and hide tab must NEVER reset conversation state
    socketService.setConnected(false)
    socketService.trigger('disconnect', 'transport close')
    documentObj.visibilityState = 'hidden'
    documentObj.dispatch('visibilitychange')

    expect(chat.isConnected.value).toBe(false)
    expect(chat.conversationId.value).toBe('conv-saved-1')
    expect(chat.messages.value).toHaveLength(1)
    expect(chat.streamingText.value).toBe('Sebagian teks')
    expect(chat.activeRunId.value).toBe('run-1')

    // Cross-tab storage reset clears local state
    windowObj.dispatch('storage', { key: CONVERSATION_STORAGE_KEY, newValue: null })
    expect(chat.conversationId.value).toBeNull()
    expect(chat.messages.value).toHaveLength(0)
    expect(chat.activeRunId.value).toBeNull()
  })

  it('re-joins on connect, visibilitychange=visible, and online, and falls back to HTTP sync when offline', async () => {
    const socketService = createMockSocketService(false)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-42' })
    const windowObj = createMockEventTarget()
    const documentObj = createMockEventTarget()
    const apiService = {
      fetchConversationSync: vi.fn().mockResolvedValue({
        conversation_id: 'conv-42',
        status: 'completed',
        active_run: null,
        last_run: null,
        messages: [
          {
            id: 'm-10',
            role: 'assistant',
            content: 'Sinkronisasi HTTP berhasil',
            meta: { export_id: 'exp-99' },
          },
        ],
      }),
    }

    const chat = useChatConversation({ socketService, storage, windowObj, documentObj, apiService })
    chat.init()
    await Promise.resolve()
    await Promise.resolve()

    // Initial prefetch while disconnected uses HTTP fallback
    expect(apiService.fetchConversationSync).toHaveBeenCalledWith('conv-42', {
      afterMessageId: null,
      limit: 50,
    })
    expect(chat.messages.value).toHaveLength(1)
    expect(chat.messages.value[0].exportId).toBe('exp-99')
    expect(chat.lastMessageId.value).toBe('m-10')

    // Reconnect triggers join_conversation with after_message_id
    socketService.setConnected(true)
    socketService.trigger('connect')
    await Promise.resolve()

    expect(socketService.emitWithAck).toHaveBeenCalledWith('join_conversation', {
      conversation_id: 'conv-42',
      after_message_id: 'm-10',
      limit: 50,
    })

    // Visibility change to visible triggers sync
    documentObj.visibilityState = 'visible'
    documentObj.dispatch('visibilitychange')
    await Promise.resolve()
    expect(socketService.emitWithAck).toHaveBeenCalledTimes(2)

    // Window online triggers sync; if offline, attempts reconnect + HTTP fallback
    socketService.setConnected(false)
    socketService.connect = vi.fn() // keep disconnected to test HTTP fallback branch
    windowObj.dispatch('online')
    await Promise.resolve()
    expect(socketService.connect).toHaveBeenCalled()
    expect(apiService.fetchConversationSync).toHaveBeenCalledTimes(2)
  })

  it('deduplicates messages on conversation_sync, handles active_run=null and last_run.error once', () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage()
    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService: createDefaultApiService(),
    })
    chat.init()

    // Send optimistic user message
    chat.sendMessage('Berapa panjang pipa?')
    const optimisticClientId = chat.messages.value[0].clientMessageId
    expect(chat.messages.value[0].pending).toBe(true)

    // First sync has active_run
    chat.applyConversationSync({
      conversation_id: 'conv-sync-1',
      status: 'processing',
      current_status_message: 'Mengambil data...',
      active_run: {
        run_id: 'run-77',
        mode: 'stream',
        status: 'processing',
        current_status_message: 'Mengambil data...',
        partial_text: '',
        last_seq: 1,
        last_tool: 'query_database',
      },
      last_run: null,
      messages: [
        {
          id: 'srv-u-1',
          role: 'user',
          content: 'Berapa panjang pipa?',
          client_message_id: optimisticClientId,
        },
      ],
    })

    expect(chat.conversationId.value).toBe('conv-sync-1')
    expect(chat.messages.value).toHaveLength(1)
    expect(chat.messages.value[0].id).toBe('srv-u-1')
    expect(chat.messages.value[0].pending).toBe(false)
    expect(chat.activeSteps.value.length).toBeGreaterThan(0)
    expect(chat.isInputLocked.value).toBe(true)

    // Second sync: active_run === null and last_run.error present
    chat.applyConversationSync({
      conversation_id: 'conv-sync-1',
      status: 'error',
      active_run: null,
      last_run: {
        run_id: 'run-77',
        status: 'interrupted',
        error: { code: 'GATEWAY_TIMEOUT', message: 'Backend timeout' },
      },
      messages: [
        {
          id: 'srv-u-1',
          role: 'user',
          content: 'Berapa panjang pipa?',
          client_message_id: optimisticClientId,
        },
      ],
    })

    expect(chat.messages.value).toHaveLength(1)
    expect(chat.streamingMessage.value).toBeNull()
    expect(chat.isInputLocked.value).toBe(false)
    expect(chat.notification.value?.type).toBe('error')
    expect(chat.notification.value?.message).toContain('Backend timeout')

    // Dismissing notification prevents re-showing on subsequent sync for the same run_id
    chat.dismissNotification()
    expect(chat.notification.value).toBeNull()

    chat.applyConversationSync({
      conversation_id: 'conv-sync-1',
      status: 'error',
      active_run: null,
      last_run: {
        run_id: 'run-77',
        status: 'interrupted',
        error: { code: 'GATEWAY_TIMEOUT', message: 'Backend timeout' },
      },
      messages: [],
    })
    expect(chat.notification.value).toBeNull()
  })

  it('sends user_ask with client_message_id, reconciles ack/message_accepted, and rejects offline sends without dropping draft', () => {
    const socketService = createMockSocketService(false)
    const storage = createMemoryStorage()
    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService: createDefaultApiService(),
    })
    chat.init()

    // While offline -> returns false, triggers reconnect, shows warning
    const sentOffline = chat.sendMessage('Pertanyaan saat offline')
    expect(sentOffline).toBe(false)
    expect(chat.messages.value).toHaveLength(0)
    expect(chat.notification.value?.code).toBe('OFFLINE')
    expect(socketService.connect).toHaveBeenCalled()

    // Online -> emits user_ask with ack
    socketService.setConnected(true)
    socketService.setAckResponder((event, payload, ack) => {
      if (event === 'user_ask') {
        ack({
          conversation_id: 'conv-new-9',
          run_id: 'run-new-9',
          user_message_id: 'msg-u-9',
          client_message_id: payload.client_message_id,
        })
      }
    })

    const sentOnline = chat.sendMessage('Cara login digio?')
    expect(sentOnline).toBe(true)
    expect(socketService.emit).toHaveBeenCalledWith(
      'user_ask',
      expect.objectContaining({
        question: 'Cara login digio?',
        client_message_id: expect.any(String),
        client_type: 'web',
      }),
      expect.any(Function),
    )
    const userAskCall = socketService.emit.mock.calls.find(([event]) => event === 'user_ask')
    expect(userAskCall?.[1]).not.toHaveProperty('location')
    expect(chat.conversationId.value).toBe('conv-new-9')
    expect(chat.activeRunId.value).toBe('run-new-9')
    expect(chat.messages.value[0].id).toBe('msg-u-9')
    expect(chat.lastMessageId.value).toBe('msg-u-9')
  })

  it('filters room events by conversation_id and seq, handles streaming/non-streaming/errors', () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-room-1' })
    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService: createDefaultApiService(),
    })
    chat.init()

    socketService.trigger('message_accepted', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      user_message_id: 'u-10',
    })

    // Mismatched conversation_id is ignored
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-other',
      run_id: 'run-10',
      seq: 1,
      type: 'token',
      content: 'Salah room',
    })
    expect(chat.streamingText.value).toBe('')

    // Status + tokens with seq 0, 1, duplicate 1, 2 (delta)
    socketService.trigger('status', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      seq: 0,
      message: 'Menganalisis pertanyaan...',
    })
    expect(chat.statusMessage.value).toBe('Menganalisis pertanyaan...')

    socketService.trigger('ai_stream', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      seq: 1,
      type: 'token',
      content: 'Halo ',
    })
    // Duplicate seq 1 ignored
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      seq: 1,
      type: 'token',
      content: 'Halo ',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      seq: 2,
      type: 'delta',
      delta: 'Digio!',
    })
    expect(chat.streamingText.value).toBe('Halo Digio!')

    // Done event commits permanent assistant message with export_id
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-room-1',
      run_id: 'run-10',
      seq: 3,
      type: 'done',
      message_id: 'a-10',
      answer: 'Halo Digio!',
      meta: { export_id: 'exp-10' },
    })

    expect(chat.activeRunId.value).toBeNull()
    expect(chat.streamingText.value).toBe('')
    expect(chat.isInputLocked.value).toBe(false)
    expect(chat.messages.value).toHaveLength(1)
    expect(chat.messages.value[0].id).toBe('a-10')
    expect(chat.messages.value[0].exportId).toBe('exp-10')

    // Non-streaming receive_message
    socketService.trigger('receive_message', {
      conversation_id: 'conv-room-1',
      run_id: 'run-11',
      seq: 1,
      message_id: 'a-11',
      answer: 'Jawaban non-streaming',
    })
    expect(chat.messages.value).toHaveLength(2)
    expect(chat.messages.value[1].text).toBe('Jawaban non-streaming')

    // conversation_error CONVERSATION_BUSY preserves active run & triggers sync
    chat.activeRunId.value = 'run-active'
    chat.streamingText.value = 'Sedang jalan'
    socketService.trigger('conversation_error', {
      code: 'CONVERSATION_BUSY',
      message: 'Masih diproses',
    })
    expect(chat.activeRunId.value).toBe('run-active')
    expect(chat.streamingText.value).toBe('Sedang jalan')
    expect(chat.notification.value?.code).toBe('CONVERSATION_BUSY')

    // conversation_error CONVERSATION_NOT_FOUND clears stored conversationId
    socketService.trigger('conversation_error', { code: 'CONVERSATION_NOT_FOUND' })
    expect(chat.conversationId.value).toBeNull()
    expect(storage.removeItem).toHaveBeenCalledWith(CONVERSATION_STORAGE_KEY)

    // conversation_error UNAUTHORIZED unlocks input & notifies
    chat.activeRunId.value = 'run-x'
    socketService.trigger('conversation_error', { code: 'UNAUTHORIZED' })
    expect(chat.isInputLocked.value).toBe(false)
    expect(chat.notification.value?.code).toBe('UNAUTHORIZED')
  })

  it('leaves room on startNewChat and removes all socket and DOM listeners on dispose', () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-to-leave' })
    const windowObj = createMockEventTarget()
    const documentObj = createMockEventTarget()

    const chat = useChatConversation({ socketService, storage, windowObj, documentObj, apiService: createDefaultApiService() })
    chat.init()

    expect(socketService.getListenerCount('ai_stream')).toBe(1)
    expect(documentObj.listenerCount('visibilitychange')).toBe(1)
    expect(windowObj.listenerCount('online')).toBe(1)
    expect(windowObj.listenerCount('storage')).toBe(1)

    chat.startNewChat()
    expect(socketService.emit).toHaveBeenCalledWith('leave_conversation', {
      conversation_id: 'conv-to-leave',
    })
    expect(chat.conversationId.value).toBeNull()
    expect(storage.removeItem).toHaveBeenCalledWith(CONVERSATION_STORAGE_KEY)

    chat.dispose()
    expect(socketService.getListenerCount('connect')).toBe(0)
    expect(socketService.getListenerCount('ai_stream')).toBe(0)
    expect(socketService.getListenerCount('conversation_sync')).toBe(0)
    expect(socketService.getListenerCount('conversation_error')).toBe(0)
    expect(socketService.getManagerListenerCount('reconnect_attempt')).toBe(0)
    expect(documentObj.listenerCount('visibilitychange')).toBe(0)
    expect(windowObj.listenerCount('online')).toBe(0)
    expect(windowObj.listenerCount('storage')).toBe(0)
    expect(socketService.disconnect).toHaveBeenCalled()
  })

  it('loads sidebar conversations, supports cursor pagination with dedup, and handles 503 HISTORY_UNAVAILABLE without blocking new chat', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage()
    const apiService = createDefaultApiService({
      fetchConversations: vi
        .fn()
        .mockResolvedValueOnce({
          items: [
            { conversation_id: 'c-2', title: 'Chat Dua', last_message_preview: 'Halo' },
            { conversation_id: 'c-1', title: 'Chat Satu', last_message_preview: 'Hi' },
          ],
          has_more: true,
          next_cursor: 'cursor-2',
        })
        .mockResolvedValueOnce({
          items: [
            { conversation_id: 'c-1', title: 'Chat Satu', last_message_preview: 'Hi' }, // duplicate
            { conversation_id: 'c-0', title: 'Chat Nol', last_message_preview: 'Old' },
          ],
          has_more: false,
          next_cursor: null,
        })
        .mockRejectedValueOnce(
          Object.assign(new Error('DB unreachable'), {
            status: 503,
            code: 'HISTORY_UNAVAILABLE',
          }),
        ),
    })

    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService,
    })
    chat.init()
    await Promise.resolve()
    await Promise.resolve()

    expect(chat.conversations.value.map((c) => c.conversation_id)).toEqual(['c-2', 'c-1'])
    expect(chat.hasMoreConversations.value).toBe(true)
    expect(chat.nextCursor.value).toBe('cursor-2')

    await chat.loadMoreConversations()
    expect(chat.conversations.value.map((c) => c.conversation_id)).toEqual(['c-2', 'c-1', 'c-0'])
    expect(chat.hasMoreConversations.value).toBe(false)

    // 503 error sets isHistoryUnavailable without throwing or blocking sendMessage
    await chat.loadConversations()
    expect(chat.isHistoryUnavailable.value).toBe(true)
    expect(chat.historyError.value?.code).toBe('HISTORY_UNAVAILABLE')

    const sent = chat.sendMessage('Tetap bisa chat baru')
    expect(sent).toBe(true)
    expect(socketService.emit).toHaveBeenCalledWith(
      'user_ask',
      expect.objectContaining({ question: 'Tetap bisa chat baru' }),
      expect.any(Function),
    )
  })

  it('selects conversation from sidebar (socket & HTTP fallback), resumes active_run, and prevents rapid switch races', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-old' })

    let resolveSlowSync
    const apiService = createDefaultApiService({
      fetchConversations: vi.fn().mockResolvedValue({
        items: [
          { conversation_id: 'conv-hist-1', title: 'Riwayat 1' },
          { conversation_id: 'conv-hist-2', title: 'Riwayat 2' },
        ],
        has_more: false,
        next_cursor: null,
      }),
      fetchConversationSync: vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSlowSync = resolve
          }),
      ),
    })

    socketService.setAckResponder((event, payload, ack) => {
      if (event === 'join_conversation' && payload.conversation_id === 'conv-hist-1') {
        ack({
          conversation_id: 'conv-hist-1',
          title: 'Riwayat 1',
          status: 'streaming',
          current_status_message: 'Melanjutkan jawaban...',
          active_run: {
            run_id: 'run-hist-1',
            mode: 'stream',
            status: 'streaming',
            current_status_message: 'Melanjutkan jawaban...',
            partial_text: 'Jawaban sebagian',
            last_seq: 5,
            last_tool: null,
          },
          last_run: null,
          messages: [
            { id: 'h-1', role: 'user', content: 'Pertanyaan 1', status: 'completed' },
          ],
          has_more_messages: true,
        })
      }
    })

    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService,
    })
    chat.init()
    await Promise.resolve()

    await chat.selectConversation('conv-hist-1')
    expect(socketService.emit).toHaveBeenCalledWith('leave_conversation', {
      conversation_id: 'conv-old',
    })
    expect(chat.conversationId.value).toBe('conv-hist-1')
    expect(chat.conversationTitle.value).toBe('Riwayat 1')
    expect(chat.hasMoreMessages.value).toBe(true)
    expect(chat.activeRunId.value).toBe('run-hist-1')
    expect(chat.streamingText.value).toBe('Jawaban sebagian')
    expect(chat.isInputLocked.value).toBe(true)

    // Switch while offline -> uses HTTP /sync, and rapid switch to startNewChat ignores stale sync
    socketService.setConnected(false)
    const pendingSelect = chat.selectConversation('conv-hist-2')
    chat.startNewChat()

    resolveSlowSync({
      conversation_id: 'conv-hist-2',
      title: 'Riwayat 2',
      status: 'completed',
      active_run: null,
      messages: [{ id: 'stale-m', role: 'user', content: 'Stale' }],
      has_more_messages: false,
    })
    await pendingSelect

    expect(chat.conversationId.value).toBeNull()
    expect(chat.messages.value).toHaveLength(0)
  })

  it('auto-refreshes sidebar on message_accepted and ai_stream done, and loads older messages without duplicates', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage()
    const apiService = createDefaultApiService({
      fetchConversations: vi
        .fn()
        .mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
        .mockResolvedValueOnce({
          items: [
            {
              conversation_id: 'conv-new-1',
              title: 'Pertanyaan baru user',
              status: 'processing',
              last_message_preview: 'Pertanyaan baru user',
            },
          ],
          has_more: false,
          next_cursor: null,
        })
        .mockResolvedValueOnce({
          items: [
            {
              conversation_id: 'conv-new-1',
              title: 'Auto Title dari Backend',
              status: 'completed',
              last_message_preview: 'Jawaban final',
            },
          ],
          has_more: false,
          next_cursor: null,
        }),
      fetchOlderMessages: vi.fn().mockResolvedValue({
        conversation_id: 'conv-new-1',
        title: 'Auto Title dari Backend',
        messages: [
          { id: 'm-0', role: 'user', content: 'Pesan paling lama', status: 'completed' },
          { id: 'm-1', role: 'user', content: 'Pertanyaan baru user', status: 'completed' }, // duplicate
        ],
        has_more: false,
        next_before_message_id: null,
      }),
    })

    socketService.setAckResponder((event, payload, ack) => {
      if (event === 'user_ask') {
        ack({
          conversation_id: 'conv-new-1',
          run_id: 'run-new-1',
          user_message_id: 'm-1',
          client_message_id: payload.client_message_id,
        })
      }
    })

    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService,
    })
    chat.init()
    await Promise.resolve()

    chat.sendMessage('Pertanyaan baru user')
    await Promise.resolve()
    await Promise.resolve()

    expect(chat.conversations.value[0]?.conversation_id).toBe('conv-new-1')

    socketService.trigger('ai_stream', {
      conversation_id: 'conv-new-1',
      run_id: 'run-new-1',
      seq: 1,
      type: 'done',
      message_id: 'm-2',
      answer: 'Jawaban final',
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(apiService.fetchConversations).toHaveBeenCalledTimes(3)
    expect(chat.conversations.value[0]?.title).toBe('Auto Title dari Backend')

    // Enable pagination and load older messages
    chat.hasMoreMessages.value = true
    chat.nextBeforeMessageId.value = 'm-1'
    await chat.loadOlderMessages()

    expect(apiService.fetchOlderMessages).toHaveBeenCalledWith('conv-new-1', {
      beforeMessageId: 'm-1',
      limit: 50,
    })
    expect(chat.messages.value.map((m) => m.id)).toEqual(['m-0', 'm-1', 'm-2'])
    expect(chat.hasMoreMessages.value).toBe(false)
  })

  it('renames conversation and deletes active or busy conversation safely', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-active' })
    const apiService = createDefaultApiService({
      fetchConversations: vi.fn().mockResolvedValue({
        items: [
          { conversation_id: 'conv-active', title: 'Judul Awal' },
          { conversation_id: 'conv-busy', title: 'Sedang Proses' },
        ],
        has_more: false,
        next_cursor: null,
      }),
      renameConversation: vi.fn().mockResolvedValue({
        conversation_id: 'conv-active',
        title: 'Judul Terupdate',
        updated_at: '2026-12-09T04:00:00Z',
      }),
      deleteConversation: vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Chat masih memproses jawaban'), {
            status: 409,
            code: 'CONVERSATION_BUSY',
          }),
        )
        .mockResolvedValueOnce({
          conversation_id: 'conv-active',
          deleted: true,
          deleted_at: '2026-12-09T04:05:00Z',
        }),
    })

    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService,
    })
    chat.init()
    await Promise.resolve()
    await Promise.resolve()

    // Rename active conversation updates both sidebar and header title
    const renameRes = await chat.renameConversationById('conv-active', 'Judul Terupdate')
    expect(renameRes.ok).toBe(true)
    expect(chat.conversationTitle.value).toBe('Judul Terupdate')
    expect(chat.conversations.value[0].title).toBe('Judul Terupdate')

    // 409 CONVERSATION_BUSY keeps item and shows warning notification
    const busyRes = await chat.deleteConversationById('conv-busy')
    expect(busyRes.ok).toBe(false)
    expect(chat.conversations.value).toHaveLength(2)
    expect(chat.notification.value?.code).toBe('CONVERSATION_BUSY')
    expect(chat.notification.value?.type).toBe('warning')

    // Deleting active conversation emits leave_conversation and resets to New Chat
    const delRes = await chat.deleteConversationById('conv-active')
    expect(delRes.ok).toBe(true)
    expect(socketService.emit).toHaveBeenCalledWith('leave_conversation', {
      conversation_id: 'conv-active',
    })
    expect(chat.conversationId.value).toBeNull()
    expect(chat.conversationTitle.value).toBe('')
    expect(chat.conversations.value.map((c) => c.conversation_id)).toEqual(['conv-busy'])
  })

  it('handles ai_stream token types (token/chunk/delta/content/message) and ignores metadata/nearby_assets without polluting answer text', () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-meta-1' })
    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService: createDefaultApiService(),
    })
    chat.init()

    socketService.trigger('message_accepted', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      user_message_id: 'u-meta-1',
    })

    // Metadata events before first token must not append text or flip hasFirstToken
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 1,
      type: 'nearby_assets',
      text: 'SHOULD_NOT_APPEND',
      content: 'SHOULD_NOT_APPEND',
      answer: 'SHOULD_NOT_TRIGGER_LEGACY_RECEIVE',
      nearby_assets: [
        { id: 'asset-1', name: 'Pipa Distribusi A', distance_m: 120 },
      ],
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 2,
      type: 'metadata',
      content: 'IGNORE_METADATA_TEXT',
      meta: { source: 'gis' },
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 3,
      type: 'meta',
      message: 'IGNORE_META_TEXT',
    })

    expect(chat.streamingText.value).toBe('')
    expect(chat.streamingMessage.value?.hasFirstToken).toBe(false)
    expect(chat.messages.value).toHaveLength(0)

    // Token events across all supported token types
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 4,
      type: 'token',
      token: 'A',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 5,
      type: 'chunk',
      content: 'B',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 6,
      type: 'delta',
      delta: 'C',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 7,
      type: 'content',
      content: 'D',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 8,
      type: 'message',
      message: 'E',
    })

    expect(chat.streamingText.value).toBe('ABCDE')

    // Done event without nearby_assets merges buffered nearby_assets from stream metadata
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-1',
      seq: 9,
      type: 'done',
      message_id: 'a-meta-1',
      answer: 'ABCDE',
    })

    expect(chat.messages.value).toHaveLength(1)
    expect(chat.messages.value[0].text).toBe('ABCDE')
    expect(chat.messages.value[0].nearbyAssets).toEqual([
      { id: 'asset-1', name: 'Pipa Distribusi A', distance_m: 120 },
    ])
    expect(chat.messages.value[0].meta?.nearby_assets).toEqual([
      { id: 'asset-1', name: 'Pipa Distribusi A', distance_m: 120 },
    ])

    // Done event carrying meta.nearby_assets directly
    socketService.trigger('message_accepted', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-2',
      user_message_id: 'u-meta-2',
    })
    socketService.trigger('ai_stream', {
      conversation_id: 'conv-meta-1',
      run_id: 'run-meta-2',
      seq: 1,
      type: 'done',
      message_id: 'a-meta-2',
      answer: 'Selesai tanpa stream token',
      meta: {
        nearby_assets: [{ id: 'asset-2', name: 'Meter Station B' }],
      },
    })

    expect(chat.messages.value[1].nearbyAssets).toEqual([
      { id: 'asset-2', name: 'Meter Station B' },
    ])
  })

  it('safely normalizes userMessage.meta.client_type and assistant meta.nearby_assets across conversation_sync and loadOlderMessages', async () => {
    const socketService = createMockSocketService(true)
    const storage = createMemoryStorage({ [CONVERSATION_STORAGE_KEY]: 'conv-cross-device' })
    const apiService = createDefaultApiService({
      fetchOlderMessages: vi.fn().mockResolvedValue({
        conversation_id: 'conv-cross-device',
        title: 'Cross-device Chat',
        messages: [
          {
            id: 'old-u-1',
            role: 'user',
            content: 'Pesan lama dari mobile',
            meta: { client_type: 'mobile' },
          },
          {
            id: 'old-a-1',
            role: 'assistant',
            content: 'Aset terdekat ditemukan',
            meta: { nearby_assets: [{ id: 'a-old', name: 'Valve X' }] },
          },
          {
            id: 'old-a-2',
            role: 'assistant',
            content: 'Pesan lama tanpa meta',
          },
        ],
        has_more: false,
        next_before_message_id: null,
      }),
    })

    const chat = useChatConversation({
      socketService,
      storage,
      windowObj: createMockEventTarget(),
      documentObj: createMockEventTarget(),
      apiService,
    })
    chat.init()

    chat.applyConversationSync({
      conversation_id: 'conv-cross-device',
      status: 'completed',
      active_run: null,
      has_more_messages: true,
      messages: [
        {
          id: 'cur-u-1',
          role: 'user',
          content: 'Cek dari mobile',
          meta: { client_type: 'mobile' },
        },
        {
          id: 'cur-a-1',
          role: 'assistant',
          content: 'Daftar aset sekitar Anda',
          meta: { nearby_assets: [{ id: 'a-cur', name: 'Regulator Y' }] },
        },
      ],
    })

    expect(chat.messages.value).toHaveLength(2)
    expect(chat.messages.value[0].meta?.client_type).toBe('mobile')
    expect(chat.messages.value[0].nearbyAssets).toBeNull()
    expect(chat.messages.value[1].nearbyAssets).toEqual([{ id: 'a-cur', name: 'Regulator Y' }])

    await chat.loadOlderMessages()
    expect(chat.messages.value).toHaveLength(5)
    expect(chat.messages.value[0].meta?.client_type).toBe('mobile')
    expect(chat.messages.value[1].nearbyAssets).toEqual([{ id: 'a-old', name: 'Valve X' }])
    expect(chat.messages.value[2].meta).toBeNull()
    expect(chat.messages.value[2].nearbyAssets).toBeNull()
  })
})
