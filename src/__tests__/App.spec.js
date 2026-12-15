import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const mockState = vi.hoisted(() => {
  const listeners = new Map()
  let connected = true
  let emitSpy = null

  return {
    reset() {
      listeners.clear()
      connected = true
      emitSpy = vi.fn((event, payload, ack) => {
        if (event === 'user_ask' && typeof ack === 'function') {
          ack({
            conversation_id: payload.conversation_id || 'conv-test-1',
            run_id: 'run-test-1',
            user_message_id: 'srv-user-1',
            client_message_id: payload.client_message_id,
          })
        } else if (event === 'join_conversation' && typeof ack === 'function') {
          ack({
            conversation_id: payload.conversation_id,
            status: 'idle',
            active_run: null,
            messages: [],
          })
        }
      })
    },
    setConnected(val) {
      connected = val
    },
    getEmitSpy() {
      return emitSpy
    },
    trigger(event, payload) {
      for (const handler of listeners.get(event) || []) {
        handler(payload)
      }
    },
    createWrapper() {
      return {
        updateAuth: vi.fn(),
        on: vi.fn((event, handler) => {
          if (!listeners.has(event)) listeners.set(event, new Set())
          listeners.get(event).add(handler)
        }),
        off: vi.fn((event, handler) => {
          listeners.get(event)?.delete(handler)
        }),
        onManager: vi.fn(),
        offManager: vi.fn(),
        emit: (...args) => emitSpy(...args),
        emitWithAck: vi.fn(
          (event, payload) =>
            new Promise((resolve) => {
              emitSpy(event, payload, resolve)
            }),
        ),
        connect: vi.fn(() => {
          connected = true
        }),
        disconnect: vi.fn(() => {
          connected = false
        }),
        isConnected: () => connected,
        getSocketId: () => 'sock-ui-1',
      }
    },
  }
})

vi.mock('../services/chatSocket.js', () => ({
  createChatSocket: () => mockState.createWrapper(),
  buildSocketAuthPayload: (id) =>
    id ? { conversation_id: id, client_type: 'web' } : { client_type: 'web' },
}))

import App from '../App.vue'

function jsonRes(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: () => Promise.resolve(body),
  }
}

function clearUserNameCookie() {
  document.cookie = 'ULFA_USER_NAME=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
}

describe('App', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    clearUserNameCookie()
    mockState.reset()
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        if (String(url).includes('/api/conversations')) {
          return Promise.resolve(
            jsonRes({
              success: true,
              data: { items: [], has_more: false, next_cursor: null },
            }),
          )
        }
        return Promise.resolve(jsonRes({ success: true, data: {} }))
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.clear()
    clearUserNameCookie()
  })

  it('mounts and renders welcome screen with Chat Baru button and Online status', async () => {
    const wrapper = mount(App)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Let ULFA help with anything')
    expect(wrapper.text()).toContain('Chat Baru')
    expect(wrapper.text()).toContain('Online')
    wrapper.unmount()
  })

  it('streams direct tokens with hybrid progress bar, tool stepper, and target=_blank markdown links', async () => {
    const wrapper = mount(App)

    await wrapper.find('input[type="text"]').setValue('Dimana lokasi pipa?')
    await wrapper.find('form').trigger('submit.prevent')

    expect(wrapper.text()).toContain('Dimana lokasi pipa?')
    expect(wrapper.text()).toContain('Memahami pertanyaan...')

    vi.advanceTimersByTime(1500)
    await wrapper.vm.$nextTick()

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 1,
      type: 'tool_start',
      tool: 'pipe_asset_lookup',
      message: 'Sedang mengambil data aset pipa...',
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Alur Proses AI')
    expect(wrapper.text()).toContain('Sedang mengambil data aset pipa...')

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 2,
      type: 'tool_end',
      tool: 'pipe_asset_lookup',
      status: 'success',
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Menyusun jawaban...')

    // First token hides waiting progress bar and renders text directly
    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 3,
      type: 'token',
      content: 'Lihat di [Google Maps](https://www.google.com/maps?q=-6.2,106.8)',
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('Menyusun jawaban...')

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 4,
      type: 'done',
      message_id: 'srv-bot-1',
      answer: 'Lihat di [Google Maps](https://www.google.com/maps?q=-6.2,106.8)',
    })
    await wrapper.vm.$nextTick()

    const link = wrapper.find('.markdown-content a')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('https://www.google.com/maps?q=-6.2,106.8')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    wrapper.unmount()
  })

  it('renders ChartMessage from done event and non-streaming receive_message', async () => {
    const wrapper = mount(App)

    const sampleChart = {
      type: 'line',
      title: 'Pertumbuhan Panjang Pipa PGN',
      labels: ['2022', '2023', '2024', '2025'],
      datasets: [
        {
          label: 'Panjang (km)',
          data: [10100.0, 10850.5, 11420.0, 12100.25],
          borderColor: '#2563EB',
        },
      ],
      options: { responsive: true },
      trend: {
        direction: 'naik',
        consistency: 'konsisten',
        r_squared: 0.998,
        overall_change_pct: 19.8,
        cagr_pct: 6.21,
      },
    }

    await wrapper.find('input[type="text"]').setValue('Tampilkan grafik')
    await wrapper.find('form').trigger('submit.prevent')

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 1,
      type: 'done',
      message_id: 'srv-chart-1',
      answer: 'Berikut grafik pertumbuhan panjang pipa PGN.',
      chart: sampleChart,
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.chart-message-card').exists()).toBe(true)
    expect(wrapper.text()).toContain('Tren: Naik (Konsisten)')
    expect(wrapper.text()).toContain('Download PNG')

    // Non-streaming receive_message with pie chart
    mockState.trigger('receive_message', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-2',
      seq: 1,
      message_id: 'srv-chart-2',
      answer: 'Distribusi aset pipa.',
      chart: {
        type: 'pie',
        title: 'Distribusi',
        labels: ['SOR 1', 'SOR 2'],
        datasets: [{ label: 'Jumlah', data: [120, 80] }],
        options: { responsive: true },
      },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.findAll('.chart-message-card')).toHaveLength(2)
    wrapper.unmount()
  })

  it('renders export download button, fetches with credentials=include, and shows banner on auth error', async () => {
    let exportCallCount = 0
    const fetchMock = vi.fn((url) => {
      if (String(url).includes('/api/chat/export/')) {
        exportCallCount += 1
        if (exportCallCount === 1) {
          return Promise.resolve({
            ok: true,
            headers: { get: () => 'attachment; filename="aset-pipa.xlsx"' },
            blob: () => Promise.resolve(new Blob(['excel-bytes'])),
          })
        }
        return Promise.resolve({
          ok: false,
          status: 401,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({ code: 'UNAUTHORIZED', message: 'Sesi habis' }),
        })
      }
      return Promise.resolve(
        jsonRes({ success: true, data: { items: [], has_more: false, next_cursor: null } }),
      )
    })

    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock-url'),
      revokeObjectURL: vi.fn(),
    })

    const wrapper = mount(App)
    await wrapper.find('input[type="text"]').setValue('Export data pipa')
    await wrapper.find('form').trigger('submit.prevent')

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 1,
      type: 'done',
      message_id: 'srv-exp-1',
      answer: 'Data siap diunduh.',
      meta: { export_id: 'exp-555' },
    })
    await wrapper.vm.$nextTick()

    const exportBtn = wrapper.find('.export-download-btn')
    expect(exportBtn.exists()).toBe(true)

    // First click succeeds
    await exportBtn.trigger('click')
    await Promise.resolve()
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/export/exp-555'),
      expect.objectContaining({ credentials: 'include' }),
    )

    // Second click returns 401 -> dismissible alert banner shown
    await exportBtn.trigger('click')
    await Promise.resolve()
    await Promise.resolve()
    await wrapper.vm.$nextTick()

    const alertBanner = wrapper.find('[role="alert"]')
    expect(alertBanner.exists()).toBe(true)
    expect(alertBanner.text()).toContain('Sesi Anda telah habis')

    await alertBanner.find('button').trigger('click')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('starts new chat via Chat Baru button and preserves input draft when offline', async () => {
    const wrapper = mount(App)

    await wrapper.find('input[type="text"]').setValue('Halo Ulfa')
    await wrapper.find('form').trigger('submit.prevent')
    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 1,
      type: 'done',
      message_id: 'srv-1',
      answer: 'Halo kembali!',
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Halo kembali!')

    // Click Chat Baru
    const newChatBtn = wrapper.find('button[title="Mulai percakapan baru"]')
    await newChatBtn.trigger('click')
    expect(mockState.getEmitSpy()).toHaveBeenCalledWith('leave_conversation', {
      conversation_id: 'conv-test-1',
    })
    expect(wrapper.text()).toContain('Let ULFA help with anything')

    // Offline draft preservation
    mockState.setConnected(false)
    mockState.trigger('disconnect', 'io client disconnect')
    await wrapper.vm.$nextTick()

    const input = wrapper.find('input[type="text"]')
    await input.setValue('Draft pesan offline')
    await wrapper.find('form').trigger('submit.prevent')

    expect(input.element.value).toBe('Draft pesan offline')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders sidebar history, loads more with cursor, selects conversation with active_run resume, and loads older interrupted messages', async () => {
    const fetchMock = vi.fn((url) => {
      const urlStr = String(url)
      if (urlStr.includes('/api/conversations/conv-2/messages')) {
        return Promise.resolve(
          jsonRes({
            success: true,
            data: {
              conversation_id: 'conv-2',
              title: 'Cek Pipa SOR 1',
              messages: [
                {
                  id: 'm-older-1',
                  role: 'user',
                  content: 'Pesan lama user',
                  status: 'completed',
                },
                {
                  id: 'm-older-2',
                  role: 'assistant',
                  content: 'Respons lama terputus',
                  status: 'interrupted',
                },
              ],
              has_more: false,
              next_before_message_id: null,
            },
          }),
        )
      }
      if (urlStr.includes('cursor=cur-1')) {
        return Promise.resolve(
          jsonRes({
            success: true,
            data: {
              items: [
                {
                  conversation_id: 'conv-1',
                  title: 'Chat Lama',
                  status: 'completed',
                  last_message_preview: 'Arsip',
                  last_message_at: '2026-12-08T10:00:00Z',
                },
              ],
              has_more: false,
              next_cursor: null,
            },
          }),
        )
      }
      return Promise.resolve(
        jsonRes({
          success: true,
          data: {
            items: [
              {
                conversation_id: 'conv-2',
                title: 'Cek Pipa SOR 1',
                status: 'streaming',
                last_message_preview: 'Sedang memproses',
                last_message_at: '2026-12-09T09:00:00Z',
              },
            ],
            has_more: true,
            next_cursor: 'cur-1',
          },
        }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.text()).toContain('Cek Pipa SOR 1')
    const loadMoreSidebarBtn = wrapper.find('[data-testid="load-more-conversations-btn"]')
    expect(loadMoreSidebarBtn.exists()).toBe(true)

    await loadMoreSidebarBtn.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Chat Lama')

    // Mock join_conversation ack for conv-2 with active_run and has_more_messages
    const prevEmitSpy = mockState.getEmitSpy()
    prevEmitSpy.mockImplementation((event, payload, ack) => {
      if (event === 'join_conversation' && payload.conversation_id === 'conv-2' && ack) {
        ack({
          conversation_id: 'conv-2',
          title: 'Cek Pipa SOR 1',
          status: 'streaming',
          current_status_message: 'Menyusun tabel aset...',
          active_run: {
            run_id: 'run-resumed',
            mode: 'stream',
            status: 'streaming',
            current_status_message: 'Menyusun tabel aset...',
            partial_text: 'Sebagian jawaban berlanjut',
            last_seq: 4,
            last_tool: null,
          },
          last_run: null,
          messages: [
            { id: 'm-cur-1', role: 'user', content: 'Cek kondisi SOR 1', status: 'completed' },
          ],
          has_more_messages: true,
        })
      }
    })

    await wrapper.find('[data-conversation-id="conv-2"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="header-conversation-title"]').text()).toBe('Cek Pipa SOR 1')
    expect(wrapper.text()).toContain('Cek kondisi SOR 1')
    expect(wrapper.text()).toContain('Sebagian jawaban berlanjut')

    // Load older messages including interrupted badge
    const loadOlderBtn = wrapper.find('[data-testid="load-older-messages-btn"]')
    expect(loadOlderBtn.exists()).toBe(true)
    await loadOlderBtn.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Pesan lama user')
    expect(wrapper.text()).toContain('Respons lama terputus')
    expect(wrapper.find('[data-testid="interrupted-badge"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('supports inline rename validation/update, delete confirmation with 409 busy handling, and 503 history unavailable fallback', async () => {
    let deleteAttempt = 0
    let listAttempt = 0
    const fetchMock = vi.fn((url, init = {}) => {
      const urlStr = String(url)
      if (init.method === 'PATCH' && urlStr.includes('/api/conversations/conv-a')) {
        return Promise.resolve(
          jsonRes({
            success: true,
            data: { conversation_id: 'conv-a', title: 'Judul Diperbarui', updated_at: '2026-12-09T10:00:00Z' },
          }),
        )
      }
      if (init.method === 'DELETE' && urlStr.includes('/api/conversations/conv-a')) {
        deleteAttempt += 1
        if (deleteAttempt === 1) {
          return Promise.resolve(
            jsonRes(
              { success: false, code: 'CONVERSATION_BUSY', message: 'Chat masih memproses jawaban.' },
              { ok: false, status: 409 },
            ),
          )
        }
        return Promise.resolve(
          jsonRes({
            success: true,
            data: { conversation_id: 'conv-a', deleted: true, deleted_at: '2026-12-09T10:01:00Z' },
          }),
        )
      }
      if (urlStr.includes('/api/conversations')) {
        listAttempt += 1
        if (listAttempt === 1) {
          return Promise.resolve(
            jsonRes({
              success: true,
              data: {
                items: [{ conversation_id: 'conv-a', title: 'Judul Awal', status: 'idle' }],
                has_more: false,
                next_cursor: null,
              },
            }),
          )
        }
        return Promise.resolve(
          jsonRes(
            { success: false, code: 'HISTORY_UNAVAILABLE', message: 'PostgreSQL down' },
            { ok: false, status: 503 },
          ),
        )
      }
      return Promise.resolve(jsonRes({ success: true, data: {} }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const wrapper = mount(App)
    await flushPromises()

    // Select conv-a so header shows it too
    await wrapper.find('[data-conversation-id="conv-a"] button').trigger('click')
    await flushPromises()

    // Inline rename: empty validation then valid submit
    await wrapper.find('[aria-label="Ubah judul percakapan"]').trigger('click')
    const renameInput = wrapper.find('[aria-label="Edit judul percakapan"]')
    await renameInput.setValue('   ')
    await renameInput.element.form.dispatchEvent(new Event('submit', { cancelable: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Judul tidak boleh kosong.')

    await renameInput.setValue('Judul Diperbarui')
    await renameInput.element.form.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()

    expect(wrapper.find('[data-testid="header-conversation-title"]').text()).toBe('Judul Diperbarui')

    // First delete -> 409 CONVERSATION_BUSY warning banner
    await wrapper.find('[aria-label="Hapus percakapan"]').trigger('click')
    await wrapper.find('[data-testid="confirm-delete-btn"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('Chat masih memproses jawaban.')
    expect(wrapper.find('[data-conversation-id="conv-a"]').exists()).toBe(true)

    // Second delete -> succeeds, leaves conversation and resets to New Chat
    await wrapper.find('[aria-label="Hapus percakapan"]').trigger('click')
    await wrapper.find('[data-testid="confirm-delete-btn"]').trigger('click')
    await flushPromises()

    expect(mockState.getEmitSpy()).toHaveBeenCalledWith('leave_conversation', {
      conversation_id: 'conv-a',
    })
    expect(wrapper.find('[data-conversation-id="conv-a"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Let ULFA help with anything')
    wrapper.unmount()

    // Now test initial 503 HISTORY_UNAVAILABLE state without blocking chat input
    mockState.reset()
    const wrapper503 = mount(App)
    await flushPromises()

    expect(wrapper503.find('[data-testid="history-unavailable-state"]').exists()).toBe(true)
    expect(wrapper503.text()).toContain('Riwayat sementara tidak tersedia')
    expect(wrapper503.find('[data-testid="retry-history-btn"]').exists()).toBe(true)

    // User can still send a new message
    await wrapper503.find('input[type="text"]').setValue('Chat baru walau history 503')
    await wrapper503.find('form').trigger('submit.prevent')
    expect(mockState.getEmitSpy()).toHaveBeenCalledWith(
      'user_ask',
      expect.objectContaining({ question: 'Chat baru walau history 503' }),
      expect.any(Function),
    )
    wrapper503.unmount()
  })

  it('displays user initials from ULFA_USER_NAME cookie on user chat avatar and falls back to icon when absent', async () => {
    document.cookie = 'ULFA_USER_NAME=AHMAD%20KAFIN; path=/'
    const wrapperMulti = mount(App)
    await wrapperMulti.find('input[type="text"]').setValue('Halo')
    await wrapperMulti.find('form').trigger('submit.prevent')
    await wrapperMulti.vm.$nextTick()

    const avatarMulti = wrapperMulti.find('[data-testid="user-avatar"]')
    expect(avatarMulti.exists()).toBe(true)
    expect(avatarMulti.text()).toBe('AK')
    expect(avatarMulti.attributes('title')).toBe('AHMAD KAFIN')
    wrapperMulti.unmount()

    document.cookie = 'ULFA_USER_NAME=DZAKI; path=/'
    localStorage.clear()
    mockState.reset()
    const wrapperSingle = mount(App)
    await wrapperSingle.find('input[type="text"]').setValue('Tes satu kata')
    await wrapperSingle.find('form').trigger('submit.prevent')
    await wrapperSingle.vm.$nextTick()

    const avatarSingle = wrapperSingle.find('[data-testid="user-avatar"]')
    expect(avatarSingle.exists()).toBe(true)
    expect(avatarSingle.text()).toBe('D')
    wrapperSingle.unmount()

    clearUserNameCookie()
    localStorage.clear()
    mockState.reset()
    const wrapperEmpty = mount(App)
    await wrapperEmpty.find('input[type="text"]').setValue('Tanpa cookie')
    await wrapperEmpty.find('form').trigger('submit.prevent')
    await wrapperEmpty.vm.$nextTick()

    const avatarEmpty = wrapperEmpty.find('[data-testid="user-avatar"]')
    expect(avatarEmpty.exists()).toBe(true)
    expect(avatarEmpty.text()).toBe('👤')
    wrapperEmpty.unmount()
  })

  it('sends client_type=web without location and ignores nearby_assets metadata during streaming UI rendering', async () => {
    const wrapper = mount(App)

    await wrapper.find('input[type="text"]').setValue('Cek status pipa')
    await wrapper.find('form').trigger('submit.prevent')

    const userAskCall = mockState
      .getEmitSpy()
      .mock.calls.find(([event]) => event === 'user_ask')
    expect(userAskCall?.[1]).toMatchObject({
      question: 'Cek status pipa',
      client_type: 'web',
    })
    expect(userAskCall?.[1]).not.toHaveProperty('location')

    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 1,
      type: 'nearby_assets',
      content: 'SHOULD_NOT_RENDER',
      nearby_assets: [{ id: 'asset-99', name: 'Pipa Utama' }],
    })
    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 2,
      type: 'token',
      content: 'Status pipa normal.',
    })
    mockState.trigger('ai_stream', {
      conversation_id: 'conv-test-1',
      run_id: 'run-test-1',
      seq: 3,
      type: 'done',
      message_id: 'srv-bot-meta',
      answer: 'Status pipa normal.',
      meta: { nearby_assets: [{ id: 'asset-99', name: 'Pipa Utama' }] },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('Status pipa normal.')
    expect(wrapper.text()).not.toContain('SHOULD_NOT_RENDER')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
