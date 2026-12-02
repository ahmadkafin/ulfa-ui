import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import ChartMessage, { formatChartNumber } from '../components/ChartMessage.component.vue'

const sampleLineChart = {
  type: 'line',
  variant: 'line',
  stacked: false,
  title: 'Pertumbuhan Panjang Pipa PGN',
  labels: ['2022', '2023', '2024', '2025'],
  datasets: [
    {
      label: 'Panjang (km)',
      data: [10100.0, 10850.5, 11420.0, 12100.25],
      backgroundColor: 'rgba(37, 99, 235, 0.75)',
      borderColor: '#2563EB',
      borderWidth: 2,
      tension: 0.3,
      fill: false,
      pointRadius: 4,
    },
    {
      type: 'line',
      label: 'Garis Tren',
      data: [10124.21, 10786.53, 11448.85, 12111.16],
      borderColor: '#DC2626',
      backgroundColor: 'transparent',
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false,
      is_trendline: true,
      order: 0,
    },
  ],
  axes: {
    x: { title: 'Tahun', stacked: false },
    y: { title: 'Panjang (km)', stacked: false, beginAtZero: true },
  },
  options: {
    responsive: true,
    plugins: {
      title: { display: true, text: 'Pertumbuhan Panjang Pipa PGN' },
      legend: { display: true },
    },
    scales: {
      x: { stacked: false, title: { display: true, text: 'Tahun' } },
      y: { stacked: false, beginAtZero: true, title: { display: true, text: 'Panjang (km)' } },
    },
  },
  trend: {
    direction: 'naik',
    consistency: 'konsisten',
    r_squared: 0.998,
    slope_per_period: 662.32,
    overall_change: 2000.25,
    overall_change_pct: 19.8,
    cagr_pct: 6.21,
    peak: { label: '2025', value: 12100.25 },
    trough: { label: '2022', value: 10100.0 },
  },
}

describe('ChartMessage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing when chart prop is null or undefined', () => {
    const nullWrapper = mount(ChartMessage, { props: { chart: null } })
    expect(nullWrapper.html()).toBe('<!--v-if-->')

    const undefWrapper = mount(ChartMessage)
    expect(undefWrapper.html()).toBe('<!--v-if-->')
  })

  it('formats numbers in Indonesian locale (id-ID) with max 2 decimals', () => {
    expect(formatChartNumber(10100.0)).toBe('10.100')
    expect(formatChartNumber(10850.5)).toBe('10.850,5')
    expect(formatChartNumber(12100.25)).toBe('12.100,25')
    expect(formatChartNumber(10124.219)).toBe('10.124,22')
  })

  it('builds Chart.js config with maintainAspectRatio: false, Indonesian tooltips, and trend badge', () => {
    const wrapper = mount(ChartMessage, {
      props: { chart: sampleLineChart },
    })

    expect(wrapper.find('.h-72').exists()).toBe(true)
    expect(wrapper.text()).toContain('Tren: Naik (Konsisten)')
    expect(wrapper.text()).toContain('+19,8%')
    expect(wrapper.text()).toContain('R² 0,998')

    const config = wrapper.vm.buildChartConfig()
    expect(config.type).toBe('line')
    expect(config.data.labels).toEqual(['2022', '2023', '2024', '2025'])
    expect(config.data.datasets).toHaveLength(2)
    expect(config.options.maintainAspectRatio).toBe(false)
    expect(config.options.responsive).toBe(true)

    const tooltipLabelFn = config.options.plugins.tooltip.callbacks.label
    expect(
      tooltipLabelFn({
        dataset: { label: 'Panjang (km)' },
        parsed: { y: 10850.5 },
        raw: 10850.5,
      }),
    ).toBe('Panjang (km): 10.850,5')
  })

  it('supports stacked bar and doughnut/pie charts without trend badge when trend is absent', () => {
    const stackedBar = {
      type: 'bar',
      variant: 'stacked_bar',
      stacked: true,
      title: 'Kondisi Pipa per Wilayah',
      labels: ['SOR 1', 'SOR 2'],
      datasets: [
        { label: 'Baik', data: [100, 150] },
        { label: 'Perlu Inspeksi', data: [12, 8] },
      ],
      options: {
        responsive: true,
        scales: {
          x: { stacked: true },
          y: { stacked: true, beginAtZero: true },
        },
      },
    }

    const barWrapper = mount(ChartMessage, { props: { chart: stackedBar } })
    expect(barWrapper.text()).not.toContain('Tren:')
    const barCfg = barWrapper.vm.buildChartConfig()
    expect(barCfg.type).toBe('bar')
    expect(barCfg.options.scales.x.stacked).toBe(true)
    expect(barCfg.options.scales.y.stacked).toBe(true)

    const doughnutChart = {
      type: 'doughnut',
      title: 'Porsi Material Pipa',
      labels: ['Baja', 'PE'],
      datasets: [{ label: 'Material', data: [750, 250] }],
      options: { responsive: true },
    }

    const doughnutWrapper = mount(ChartMessage, { props: { chart: doughnutChart } })
    const doughnutCfg = doughnutWrapper.vm.buildChartConfig()
    expect(doughnutCfg.type).toBe('doughnut')
    expect(doughnutCfg.options.scales).toBeUndefined()
    const pieLabel = doughnutCfg.options.plugins.tooltip.callbacks.label({
      label: 'Baja',
      parsed: 750,
      raw: 750,
      dataset: { data: [750, 250] },
    })
    expect(pieLabel).toBe('Baja: 750 (75%)')
  })

  it('triggers PNG download via chartRef.toBase64Image() when clicking Download PNG', async () => {
    const wrapper = mount(ChartMessage, {
      props: { chart: sampleLineChart },
    })

    const mockToBase64Image = vi.fn().mockReturnValue('data:image/png;base64,iVBORw0KGgo=')
    wrapper.vm.chartRef = {
      toBase64Image: mockToBase64Image,
      destroy: vi.fn(),
    }

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const downloadBtn = wrapper.find('button')
    expect(downloadBtn.text()).toContain('Download PNG')
    await downloadBtn.trigger('click')

    expect(mockToBase64Image).toHaveBeenCalledWith('image/png', 1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
  })
})
