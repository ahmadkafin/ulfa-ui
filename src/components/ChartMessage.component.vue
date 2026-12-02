<template>
  <div
    v-if="isValidChart"
    class="chart-message-card mt-3 w-full rounded-xl border border-brand-border/80 bg-[#1f1f1f] p-3 shadow-sm"
  >
    <!-- Header: Trend Badge (optional) + Download PNG Button -->
    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
      <div v-if="trendBadge" class="flex flex-wrap items-center gap-1.5">
        <span
          class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
          :class="trendBadge.colorClass"
        >
          <span>{{ trendBadge.icon }}</span>
          <span>{{ trendBadge.mainText }}</span>
          <template v-if="trendBadge.changePctText">
            <span class="opacity-50">&bull;</span>
            <span class="font-mono font-semibold">{{ trendBadge.changePctText }}</span>
          </template>
        </span>

        <span
          v-if="trendBadge.rSquaredText"
          class="inline-flex items-center rounded-full border border-brand-border/70 bg-brand-surface/80 px-2 py-0.5 font-mono text-[10px] text-brand-text/80"
          title="Koefisien determinasi (R-squared)"
        >
          R² {{ trendBadge.rSquaredText }}
        </span>

        <span
          v-if="trendBadge.cagrText"
          class="inline-flex items-center rounded-full border border-brand-border/70 bg-brand-surface/80 px-2 py-0.5 font-mono text-[10px] text-brand-text/80"
          title="Compound Annual Growth Rate"
        >
          CAGR {{ trendBadge.cagrText }}
        </span>
      </div>
      <div v-else></div>

      <button
        type="button"
        @click="downloadPng"
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-brand-border bg-brand-surface px-2.5 py-1 text-[11px] font-medium text-brand-text/90 transition hover:border-brand-primary/60 hover:text-brand-primary"
        title="Unduh grafik sebagai gambar PNG"
      >
        <svg
          class="h-3.5 w-3.5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="2"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
          />
        </svg>
        <span>Download PNG</span>
      </button>
    </div>

    <!-- Responsive Chart Container -->
    <div class="relative h-72 w-full">
      <canvas ref="chartCanvas"></canvas>
    </div>
  </div>
</template>

<script>
import { markRaw } from 'vue'
import {
  Chart,
  BarController,
  LineController,
  PieController,
  DoughnutController,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js'

Chart.register(
  BarController,
  LineController,
  PieController,
  DoughnutController,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
)

const SUPPORTED_CHART_TYPES = new Set(['bar', 'line', 'pie', 'doughnut'])

export function formatChartNumber(value, maxDecimals = 2) {
  if (value === null || value === undefined || value === '') return ''
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return String(value)
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(num)
}

function capitalizeWord(str) {
  if (!str || typeof str !== 'string') return ''
  return str.charAt(0).toUpperCase() + str.slice(1)
}

const canvasBackgroundPlugin = {
  id: 'ulfaCanvasBackground',
  beforeDraw(chartInstance) {
    const { ctx, width, height } = chartInstance
    if (!ctx) return
    ctx.save()
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#1f1f1f'
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  },
}

export default {
  name: 'ChartMessage',
  props: {
    chart: {
      type: Object,
      default: null,
    },
  },
  computed: {
    isValidChart() {
      return Boolean(
        this.chart &&
        typeof this.chart === 'object' &&
        SUPPORTED_CHART_TYPES.has(this.chart.type) &&
        Array.isArray(this.chart.datasets),
      )
    },
    trendBadge() {
      const trend = this.chart?.trend
      if (!trend || typeof trend !== 'object') return null

      const rawDir = String(trend.direction || '').toLowerCase()
      const dirLabel = capitalizeWord(trend.direction || 'Stabil')
      const consistencyLabel = trend.consistency ? ` (${capitalizeWord(trend.consistency)})` : ''

      let colorClass = 'border-amber-500/30 bg-amber-500/10 text-amber-300'
      let icon = '→'
      if (rawDir === 'naik' || rawDir === 'up' || rawDir === 'meningkat') {
        colorClass = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
        icon = '↑'
      } else if (rawDir === 'turun' || rawDir === 'down' || rawDir === 'menurun') {
        colorClass = 'border-rose-500/30 bg-rose-500/10 text-rose-400'
        icon = '↓'
      }

      let changePctText = ''
      if (
        typeof trend.overall_change_pct === 'number' &&
        Number.isFinite(trend.overall_change_pct)
      ) {
        const sign = trend.overall_change_pct > 0 ? '+' : ''
        changePctText = `${sign}${formatChartNumber(trend.overall_change_pct, 2)}%`
      }

      let rSquaredText = ''
      if (typeof trend.r_squared === 'number' && Number.isFinite(trend.r_squared)) {
        rSquaredText = formatChartNumber(trend.r_squared, 3)
      }

      let cagrText = ''
      if (typeof trend.cagr_pct === 'number' && Number.isFinite(trend.cagr_pct)) {
        const sign = trend.cagr_pct > 0 ? '+' : ''
        cagrText = `${sign}${formatChartNumber(trend.cagr_pct, 2)}%`
      }

      return {
        icon,
        colorClass,
        mainText: `Tren: ${dirLabel}${consistencyLabel}`,
        changePctText,
        rSquaredText,
        cagrText,
      }
    },
  },
  watch: {
    chart: {
      deep: true,
      handler() {
        this.$nextTick(() => {
          this.renderChart()
        })
      },
    },
  },
  created() {
    this.chartRef = null
  },
  mounted() {
    this.renderChart()
  },
  beforeUnmount() {
    this.destroyChart()
  },
  methods: {
    buildChartConfig() {
      const rawChart = JSON.parse(JSON.stringify(this.chart))
      const rawOptions = rawChart.options || {}
      const isCircular = rawChart.type === 'pie' || rawChart.type === 'doughnut'

      const mergedScales = {}
      if (!isCircular && rawOptions.scales && typeof rawOptions.scales === 'object') {
        for (const [axisKey, axisCfg] of Object.entries(rawOptions.scales)) {
          const isNumericAxis =
            axisKey === 'y' ||
            axisCfg?.type === 'linear' ||
            (rawOptions.indexAxis === 'y' && axisKey === 'x')
          mergedScales[axisKey] = {
            ...axisCfg,
            grid: {
              color: 'rgba(255, 255, 255, 0.08)',
              ...axisCfg?.grid,
            },
            ticks: {
              color: '#9ca3af',
              ...(isNumericAxis
                ? {
                    callback: (val) => formatChartNumber(val, 2),
                  }
                : {}),
              ...axisCfg?.ticks,
            },
            title: {
              color: '#cdd1d5',
              ...axisCfg?.title,
            },
          }
        }
      }

      const options = {
        ...rawOptions,
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          ...rawOptions.plugins,
          title: {
            color: '#f3f4f6',
            ...rawOptions.plugins?.title,
          },
          legend: {
            ...rawOptions.plugins?.legend,
            labels: {
              color: '#cdd1d5',
              ...rawOptions.plugins?.legend?.labels,
            },
          },
          tooltip: {
            ...rawOptions.plugins?.tooltip,
            callbacks: {
              ...rawOptions.plugins?.tooltip?.callbacks,
              label: (context) => {
                if (isCircular) {
                  const sliceLabel = context.label || context.dataset?.label || ''
                  const val = typeof context.parsed === 'number' ? context.parsed : context.raw
                  const formatted = formatChartNumber(val, 2)
                  const dataArr = Array.isArray(context.dataset?.data) ? context.dataset.data : []
                  const total = dataArr.reduce((acc, n) => acc + (Number(n) || 0), 0)
                  if (total > 0 && typeof val === 'number') {
                    const pct = formatChartNumber((val / total) * 100, 2)
                    return sliceLabel
                      ? `${sliceLabel}: ${formatted} (${pct}%)`
                      : `${formatted} (${pct}%)`
                  }
                  return sliceLabel ? `${sliceLabel}: ${formatted}` : formatted
                }

                const dsLabel = context.dataset?.label || ''
                const indexAxis = rawOptions.indexAxis || 'x'
                const parsedVal =
                  indexAxis === 'y' ? context.parsed?.x : (context.parsed?.y ?? context.parsed)
                const rawVal = typeof parsedVal === 'number' ? parsedVal : context.raw
                const formatted = formatChartNumber(rawVal, 2)
                return dsLabel ? `${dsLabel}: ${formatted}` : formatted
              },
            },
          },
        },
        ...(!isCircular && Object.keys(mergedScales).length > 0 ? { scales: mergedScales } : {}),
      }

      return {
        type: rawChart.type,
        data: {
          labels: Array.isArray(rawChart.labels) ? rawChart.labels : [],
          datasets: Array.isArray(rawChart.datasets) ? rawChart.datasets : [],
        },
        options,
        plugins: [canvasBackgroundPlugin],
      }
    },
    renderChart() {
      this.destroyChart()
      if (!this.isValidChart) return

      const canvas = this.$refs.chartCanvas
      if (!canvas || typeof canvas.getContext !== 'function') return

      let ctx
      try {
        ctx = canvas.getContext('2d')
      } catch {
        ctx = null
      }
      if (!ctx) return

      const config = this.buildChartConfig()
      this.chartRef = markRaw(new Chart(ctx, config))
    },
    destroyChart() {
      if (this.chartRef) {
        this.chartRef.destroy()
        this.chartRef = null
      }
    },
    downloadPng() {
      if (!this.chartRef || typeof this.chartRef.toBase64Image !== 'function') return
      const dataUrl = this.chartRef.toBase64Image('image/png', 1)
      if (!dataUrl) return

      const rawTitle = this.chart?.title || this.chart?.type || 'ulfa-chart'
      const fileName =
        String(rawTitle)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'ulfa-chart'

      const link = document.createElement('a')
      link.href = dataUrl
      link.download = `${fileName}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    },
  },
}
</script>
