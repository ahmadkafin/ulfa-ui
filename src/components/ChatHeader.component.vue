<template>
  <div class="header-wrapper gap-2">
    <div class="flex items-center gap-2.5 min-w-0">
      <button
        type="button"
        data-testid="toggle-sidebar-btn"
        @click="$emit('toggleSidebar')"
        class="p-1.5 rounded-lg text-brand-text/75 hover:text-brand-primary hover:bg-brand-bg/60 border border-transparent hover:border-brand-border/60 transition cursor-pointer shrink-0"
        :aria-expanded="isSidebarOpen"
        aria-label="Toggle riwayat percakapan"
        title="Riwayat percakapan"
      >
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
        </svg>
      </button>

      <div class="relative shrink-0">
        <div class="status-indicator-wrapper">
          <img
            src="/src/assets/Ulfa-2-front-face.png"
            alt="Ulfa Avatar"
            class="w-full h-full rounded-full object-cover"
          />
        </div>
        <span
          class="status-indicator transition-colors duration-300"
          :class="indicatorDotClass"
        ></span>
      </div>
      <div class="min-w-0">
        <div class="flex items-center gap-2 min-w-0 mb-1">
          <h3 class="text-sm font-semibold text-brand-text tracking-wide leading-none shrink-0">
            Ulfa
          </h3>
          <span
            v-if="conversationTitle"
            data-testid="header-conversation-title"
            :title="conversationTitle"
            class="text-xs text-brand-text/60 truncate border-l border-brand-border/70 pl-2 leading-none"
          >
            {{ conversationTitle }}
          </span>
        </div>
        <p
          class="text-xs font-medium leading-none transition-colors duration-300"
          :class="statusTextClass"
        >
          {{ statusLabel }}
        </p>
      </div>
    </div>

    <button
      type="button"
      @click="$emit('newChat')"
      class="text-brand-text/80 hover:text-brand-primary hover:bg-brand-bg/60 border border-brand-border/60 hover:border-brand-primary/50 px-3 py-1.5 rounded-lg transition text-xs font-medium cursor-pointer flex items-center gap-1.5 shrink-0"
      title="Mulai percakapan baru"
    >
      <svg
        class="w-3.5 h-3.5"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="2"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
      </svg>
      <span>Chat Baru</span>
    </button>
  </div>
</template>

<script>
export default {
  name: 'ChatHeaderComponent',
  props: {
    isConnected: {
      type: Boolean,
      default: false,
    },
    connectionStatus: {
      type: String,
      default: 'disconnected',
    },
    conversationTitle: {
      type: String,
      default: '',
    },
    isSidebarOpen: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['newChat', 'toggleSidebar'],
  computed: {
    effectiveStatus() {
      if (this.connectionStatus && this.connectionStatus !== 'disconnected') {
        return this.connectionStatus
      }
      return this.isConnected ? 'connected' : 'disconnected'
    },
    statusLabel() {
      switch (this.effectiveStatus) {
        case 'syncing':
          return 'Menyinkronkan...'
        case 'reconnecting':
          return 'Menghubungkan ulang...'
        case 'connecting':
          return 'Menghubungkan...'
        case 'connected':
          return 'Online'
        default:
          return 'Terputus'
      }
    },
    indicatorDotClass() {
      switch (this.effectiveStatus) {
        case 'connected':
          return '!bg-emerald-500'
        case 'syncing':
        case 'reconnecting':
        case 'connecting':
          return '!bg-amber-400 animate-pulse'
        default:
          return '!bg-rose-500'
      }
    },
    statusTextClass() {
      switch (this.effectiveStatus) {
        case 'connected':
          return 'text-brand-primary'
        case 'syncing':
        case 'reconnecting':
        case 'connecting':
          return 'text-amber-300'
        default:
          return 'text-rose-400'
      }
    },
  },
}
</script>
