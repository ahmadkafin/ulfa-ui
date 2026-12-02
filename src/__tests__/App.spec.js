import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { mount } from '@vue/test-utils'
import App from '../App.vue'

describe('App', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('mounts renders properly', () => {
    const wrapper = mount(App)
    expect(wrapper.text()).toContain('Let ULFA help with anything')
  })

  it('types stream response progressively with typewriter effect', async () => {
    const wrapper = mount(App)
    const vm = wrapper.vm

    // Simulate sending message
    vm.sendMessage('Halo Ulfa')
    expect(vm.isTyping).toBe(true)
    expect(vm.messages).toHaveLength(2)
    const botMsg = vm.messages[1]
    expect(botMsg.text).toBe('')
    expect(botMsg.isStreaming).toBe(true)

    // Receive streaming token
    vm.handleAiStream({ type: 'token', content: 'Halo dunia' })
    expect(vm.typingQueue).toBe('Halo dunia')

    // Advance timers by a few ticks
    vi.advanceTimersByTime(40)
    expect(botMsg.text.length).toBeGreaterThan(0)
    expect(vm.typingQueue.length).toBeLessThan(10)

    // Send done event
    vm.handleAiStream({ type: 'done', full_content: 'Halo dunia' })
    expect(vm.isBackendDone).toBe(true)

    // Advance timers until fully drained
    vi.advanceTimersByTime(300)
    expect(botMsg.text).toBe('Halo dunia')
    expect(botMsg.isStreaming).toBe(false)
    expect(vm.isTyping).toBe(false)
  })

  it('uses hybrid stepped + smooth increment progress and hides it on first token', async () => {
    const wrapper = mount(App)
    const vm = wrapper.vm
    vm.socket.disconnect()
    vm.socket = { connected: true, emit: vi.fn(), disconnect: vi.fn() }

    vm.sendMessage('Cek data aset pipa')
    const botMsg = vm.messages[1]

    // Phase 0: initial waiting (5% -> capped at 25%)
    expect(botMsg.hasFirstToken).toBe(false)
    expect(botMsg.progress).toBe(5)
    expect(botMsg.progressLabel).toBe('Memahami pertanyaan...')

    vi.advanceTimersByTime(1500)
    expect(botMsg.progress).toBeGreaterThan(5)
    expect(botMsg.progress).toBeLessThanOrEqual(25)

    // Cap should hold even after long wait
    vi.advanceTimersByTime(15000)
    expect(botMsg.progress).toBeLessThanOrEqual(25)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain(`${botMsg.progress}%`)
    expect(wrapper.text()).toContain('Memahami pertanyaan...')

    // Phase 1: tool_start (30% -> capped at 68%)
    vm.handleAiStream({
      type: 'tool_start',
      tool: 'pipe_asset_lookup',
      message: 'Sedang mengambil data aset pipa...',
    })
    expect(botMsg.progress).toBeGreaterThanOrEqual(30)
    expect(botMsg.progressLabel).toBe('Sedang mengambil data aset pipa...')

    vi.advanceTimersByTime(15000)
    expect(botMsg.progress).toBeGreaterThan(30)
    expect(botMsg.progress).toBeLessThanOrEqual(68)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Alur Proses AI')
    expect(wrapper.text()).toContain(`${botMsg.progress}%`)
    expect(wrapper.text()).toContain('Sedang mengambil data aset pipa...')

    // Phase 2: tool_end (72% -> capped at 95%)
    vm.handleAiStream({
      type: 'tool_end',
      tool: 'pipe_asset_lookup',
      status: 'success',
    })
    expect(botMsg.progress).toBeGreaterThanOrEqual(72)
    expect(botMsg.progressLabel).toBe('Menyusun jawaban...')

    vi.advanceTimersByTime(15000)
    expect(botMsg.progress).toBeGreaterThan(72)
    expect(botMsg.progress).toBeLessThanOrEqual(95)

    // Phase 3: first token arrives -> progress bar hides automatically
    vm.handleAiStream({ type: 'token', content: 'Berikut data pipa' })
    expect(botMsg.hasFirstToken).toBe(true)
    expect(vm.progressTimer).toBeNull()

    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('Menyusun jawaban...')

    vm.handleAiStream({ type: 'done', full_content: 'Berikut data pipa' })
    vi.advanceTimersByTime(500)
    expect(botMsg.text).toBe('Berikut data pipa')
    expect(botMsg.isStreaming).toBe(false)
  })

  it('renders links in chat responses with target="_blank" and rel="noopener noreferrer"', async () => {
    const wrapper = mount(App)
    const vm = wrapper.vm

    vm.sendMessage('Dimana lokasi pipa?')
    const mdResponse = 'Lihat di [Google Maps](https://www.google.com/maps?q=-6.2,106.8)'
    vm.handleAiStream({ type: 'done', full_content: mdResponse })
    vi.advanceTimersByTime(1000)
    await wrapper.vm.$nextTick()

    const link = wrapper.find('.markdown-content a')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('https://www.google.com/maps?q=-6.2,106.8')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  it('stores chart from SSE done event, tracks chart/trend tools, and renders ChartMessage', async () => {
    const wrapper = mount(App)
    const vm = wrapper.vm

    const sampleChart = {
      type: 'line',
      variant: 'line',
      stacked: false,
      title: 'Pertumbuhan Panjang Pipa PGN',
      labels: ['2022', '2023', '2024', '2025'],
      datasets: [
        {
          label: 'Panjang (km)',
          data: [10100.0, 10850.5, 11420.0, 12100.25],
          borderColor: '#2563EB',
        },
      ],
      options: {
        responsive: true,
        plugins: {
          title: { display: true, text: 'Pertumbuhan Panjang Pipa PGN' },
          legend: { display: true },
        },
      },
      trend: {
        direction: 'naik',
        consistency: 'konsisten',
        r_squared: 0.998,
        overall_change_pct: 19.8,
        cagr_pct: 6.21,
      },
    }

    vm.sendMessage('Tampilkan grafik pertumbuhan panjang pipa PGN')
    const botMsg = vm.messages[1]

    vm.handleAiStream({
      type: 'tool_start',
      tool: 'analyze_trend',
      message: 'Sedang menganalisis tren data...',
    })
    expect(botMsg.steps.at(-1).title).toBe('Sedang menganalisis tren data...')

    vm.handleAiStream({
      type: 'tool_end',
      tool: 'analyze_trend',
      status: 'success',
    })

    vm.handleAiStream({
      type: 'tool_start',
      tool: 'generate_chart',
      message: 'Sedang menyiapkan visualisasi grafik...',
    })
    expect(botMsg.steps.at(-1).title).toBe('Sedang menyiapkan visualisasi grafik...')

    vm.handleAiStream({
      type: 'tool_end',
      tool: 'generate_chart',
      status: 'success',
    })

    vm.handleAiStream({
      type: 'done',
      full_content: 'Berikut grafik pertumbuhan panjang pipa PGN.',
      tools_used: ['query_asset_database', 'analyze_trend', 'generate_chart'],
      chart: sampleChart,
    })

    vi.advanceTimersByTime(1500)
    await wrapper.vm.$nextTick()

    expect(botMsg.chart).toEqual(sampleChart)
    expect(wrapper.find('.chart-message-card').exists()).toBe(true)
    expect(wrapper.text()).toContain('Tren: Naik (Konsisten)')
    expect(wrapper.text()).toContain('Download PNG')
  })

  it('does not render ChartMessage when chart is null or undefined, and supports non-streaming ChatResponse', async () => {
    const wrapper = mount(App)
    const vm = wrapper.vm

    // Case 1: chart is null in SSE done
    vm.sendMessage('Pertanyaan biasa tanpa grafik')
    vm.handleAiStream({
      type: 'done',
      full_content: 'Jawaban teks biasa.',
      chart: null,
    })
    vi.advanceTimersByTime(1000)
    await wrapper.vm.$nextTick()

    expect(vm.messages[1].chart).toBeNull()
    expect(wrapper.find('.chart-message-card').exists()).toBe(false)

    // Case 2: non-streaming POST /api/chat/ask ChatResponse with chart
    vm.sendMessage('Distribusi aset per wilayah')
    vm.handleChatResponse({
      success: true,
      answer: 'Berikut distribusi aset pipa per wilayah.',
      chart: {
        type: 'pie',
        title: 'Distribusi Aset Pipa',
        labels: ['SOR 1', 'SOR 2'],
        datasets: [{ label: 'Jumlah', data: [120, 80] }],
        options: { responsive: true },
      },
    })
    await wrapper.vm.$nextTick()

    expect(vm.messages[3].text).toBe('Berikut distribusi aset pipa per wilayah.')
    expect(vm.messages[3].chart?.type).toBe('pie')
    expect(wrapper.findAll('.chart-message-card')).toHaveLength(1)
  })
})
