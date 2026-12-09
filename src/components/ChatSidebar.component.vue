<template>
  <aside
    v-if="isOpen"
    class="chat-sidebar w-72 max-w-[85vw] h-full bg-[#191919] border-r border-brand-border flex flex-col shrink-0 z-30 md:relative md:z-auto fixed inset-y-0 left-0 shadow-2xl md:shadow-none"
    aria-label="Riwayat percakapan"
  >
    <!-- Top Bar -->
    <div class="px-3.5 py-3 border-b border-brand-border flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-2 h-2 rounded-full bg-brand-primary shrink-0"></span>
        <h2 class="text-xs font-semibold uppercase tracking-wider text-brand-text/80 truncate">
          Riwayat Chat
        </h2>
      </div>
      <button
        type="button"
        @click="$emit('close')"
        class="p-1.5 rounded-lg text-brand-text/60 hover:text-brand-text hover:bg-brand-surface transition cursor-pointer"
        aria-label="Tutup sidebar riwayat"
        title="Tutup sidebar"
      >
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>

    <!-- New Chat Button -->
    <div class="p-3 border-b border-brand-border/60 shrink-0">
      <button
        type="button"
        data-testid="sidebar-new-chat-btn"
        @click="$emit('newChat')"
        class="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-brand-primary/15 hover:bg-brand-primary/25 border border-brand-primary/40 text-brand-primary text-xs font-semibold transition cursor-pointer"
      >
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
        </svg>
        <span>Percakapan Baru</span>
      </button>
    </div>

    <!-- Inline retry banner when history becomes temporarily unavailable after initial load -->
    <div
      v-if="conversations.length > 0 && (isHistoryUnavailable || historyError)"
      class="mx-3 mt-2.5 px-2.5 py-2 rounded-xl border border-amber-500/40 bg-amber-950/30 text-[11px] text-amber-200 flex items-center justify-between gap-2 shrink-0"
    >
      <span class="truncate">{{ historyError?.message || 'Riwayat sementara tidak tersedia.' }}</span>
      <button
        type="button"
        @click="$emit('retry')"
        class="shrink-0 font-semibold text-brand-primary hover:underline cursor-pointer"
      >
        Coba lagi
      </button>
    </div>

    <!-- Scrollable List -->
    <div
      ref="listContainer"
      @scroll="handleListScroll"
      class="flex-1 min-h-0 overflow-y-auto p-2 space-y-1"
    >
      <!-- Loading Skeleton -->
      <div v-if="isLoading && conversations.length === 0" class="space-y-2 p-1.5">
        <div
          v-for="idx in 5"
          :key="idx"
          class="rounded-xl bg-brand-surface/70 border border-brand-border/40 p-2.5 animate-pulse space-y-2"
        >
          <div class="h-3 w-3/4 rounded bg-brand-border/70"></div>
          <div class="h-2.5 w-1/2 rounded bg-brand-border/40"></div>
        </div>
      </div>

      <!-- 503 History Unavailable State -->
      <div
        v-else-if="isHistoryUnavailable && conversations.length === 0"
        data-testid="history-unavailable-state"
        class="my-6 mx-2 p-4 rounded-2xl bg-brand-surface/60 border border-amber-500/35 text-center space-y-2.5"
      >
        <div
          class="w-9 h-9 mx-auto rounded-full bg-amber-500/15 text-amber-300 flex items-center justify-center"
        >
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
            />
          </svg>
        </div>
        <p class="text-xs font-semibold text-amber-200">Riwayat sementara tidak tersedia</p>
        <p class="text-[11px] text-brand-text/60 leading-relaxed">
          Anda tetap dapat memulai percakapan baru seperti biasa.
        </p>
        <button
          type="button"
          data-testid="retry-history-btn"
          @click="$emit('retry')"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-primary/15 hover:bg-brand-primary/25 border border-brand-primary/40 text-brand-primary text-xs font-medium transition cursor-pointer"
        >
          Coba Lagi
        </button>
      </div>

      <!-- Generic Error State -->
      <div
        v-else-if="historyError && conversations.length === 0"
        data-testid="history-error-state"
        class="my-6 mx-2 p-4 rounded-2xl bg-brand-surface/60 border border-rose-500/35 text-center space-y-2.5"
      >
        <p class="text-xs font-semibold text-rose-300">Gagal memuat riwayat</p>
        <p class="text-[11px] text-brand-text/60 leading-relaxed">
          {{ historyError.message }}
        </p>
        <button
          type="button"
          data-testid="retry-history-btn"
          @click="$emit('retry')"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-surface hover:bg-brand-border/50 border border-brand-border text-brand-text text-xs font-medium transition cursor-pointer"
        >
          Coba Lagi
        </button>
      </div>

      <!-- Empty State -->
      <div
        v-else-if="conversations.length === 0"
        class="my-8 mx-2 text-center space-y-1.5 px-3"
      >
        <p class="text-xs font-medium text-brand-text/70">Belum ada riwayat percakapan</p>
        <p class="text-[11px] text-brand-text/45">
          Kirim pesan pertama Anda untuk menyimpan percakapan.
        </p>
      </div>

      <!-- Conversation Items -->
      <template v-else>
        <div
          v-for="item in conversations"
          :key="item.conversation_id"
          :data-conversation-id="item.conversation_id"
          class="group relative rounded-xl border transition-all duration-150"
          :class="
            String(item.conversation_id) === String(activeConversationId)
              ? 'bg-brand-surface border-brand-primary/55 shadow-sm'
              : 'bg-transparent border-transparent hover:bg-brand-surface/60 hover:border-brand-border/60'
          "
        >
          <!-- Inline Rename Mode -->
          <form
            v-if="editingId === item.conversation_id"
            @submit.prevent="submitRename(item)"
            class="p-2 space-y-1.5"
            @click.stop
          >
            <input
              ref="renameInput"
              v-model="editingTitle"
              type="text"
              :maxlength="maxTitleLength"
              :disabled="renamingId === item.conversation_id"
              @keydown.esc.prevent="cancelRename"
              class="w-full bg-brand-bg border border-brand-primary/60 rounded-lg px-2.5 py-1.5 text-xs text-brand-text focus:outline-none focus:ring-1 focus:ring-brand-primary"
              placeholder="Judul percakapan..."
              aria-label="Edit judul percakapan"
            />
            <p v-if="renameValidationError" class="text-[10px] text-rose-400">
              {{ renameValidationError }}
            </p>
            <div class="flex items-center justify-end gap-1.5">
              <button
                type="button"
                @click="cancelRename"
                :disabled="renamingId === item.conversation_id"
                class="px-2 py-1 rounded-md text-[11px] text-brand-text/70 hover:text-brand-text hover:bg-brand-bg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                :disabled="renamingId === item.conversation_id"
                class="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-brand-primary text-black hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                {{ renamingId === item.conversation_id ? 'Menyimpan...' : 'Simpan' }}
              </button>
            </div>
          </form>

          <!-- Normal Display Mode -->
          <div v-else class="flex items-start gap-1.5 px-2.5 py-2">
            <button
              type="button"
              @click="$emit('selectConversation', item.conversation_id)"
              class="flex-1 min-w-0 text-left cursor-pointer focus:outline-none"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span
                    v-if="item.status === 'processing' || item.status === 'streaming'"
                    class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0"
                    title="Sedang memproses"
                  ></span>
                  <span
                    class="text-xs font-medium truncate"
                    :class="
                      String(item.conversation_id) === String(activeConversationId)
                        ? 'text-brand-primary'
                        : 'text-brand-text/90'
                    "
                  >
                    {{ item.title || 'Percakapan Baru' }}
                  </span>
                </div>
                <span class="text-[10px] text-brand-text/45 shrink-0 font-mono">
                  {{ formatTime(item.last_message_at || item.updated_at || item.created_at) }}
                </span>
              </div>
              <p
                v-if="item.last_message_preview"
                class="mt-0.5 text-[11px] text-brand-text/55 truncate"
              >
                {{ item.last_message_preview }}
              </p>
            </button>

            <!-- Action Buttons -->
            <div
              class="flex items-center gap-0.5 shrink-0 opacity-80 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
              :class="{
                '!opacity-100': String(item.conversation_id) === String(activeConversationId),
              }"
            >
              <button
                type="button"
                @click.stop="startRename(item)"
                class="p-1 rounded-md text-brand-text/55 hover:text-brand-primary hover:bg-brand-bg/70 transition cursor-pointer"
                title="Ubah judul"
                aria-label="Ubah judul percakapan"
              >
                <svg
                  class="w-3.5 h-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"
                  />
                </svg>
              </button>
              <button
                type="button"
                @click.stop="requestDelete(item)"
                class="p-1 rounded-md text-brand-text/55 hover:text-rose-400 hover:bg-brand-bg/70 transition cursor-pointer"
                title="Hapus percakapan"
                aria-label="Hapus percakapan"
              >
                <svg
                  class="w-3.5 h-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
                  />
                </svg>
              </button>
            </div>
          </div>
        </div>

        <!-- Pagination Load More -->
        <div v-if="hasMore" class="pt-2 pb-1 px-1">
          <button
            type="button"
            data-testid="load-more-conversations-btn"
            :disabled="isLoadingMore"
            @click="$emit('loadMore')"
            class="w-full py-2 px-3 rounded-xl border border-brand-border/70 bg-brand-surface/50 hover:bg-brand-surface text-xs text-brand-text/80 hover:text-brand-primary transition disabled:opacity-60 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <svg
              v-if="isLoadingMore"
              class="w-3.5 h-3.5 animate-spin text-brand-primary"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle
                class="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                stroke-width="4"
              ></circle>
              <path
                class="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
              ></path>
            </svg>
            <span>{{ isLoadingMore ? 'Memuat...' : 'Muat lebih banyak' }}</span>
          </button>
        </div>
      </template>
    </div>

    <!-- Delete Confirmation Overlay -->
    <div
      v-if="pendingDeleteItem"
      role="dialog"
      aria-modal="true"
      aria-label="Konfirmasi hapus percakapan"
      class="absolute inset-0 z-40 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        class="w-full max-w-xs rounded-2xl bg-brand-surface border border-brand-border p-4 shadow-xl space-y-3"
      >
        <h3 class="text-sm font-semibold text-brand-text">Hapus percakapan?</h3>
        <p class="text-xs text-brand-text/75 leading-relaxed">
          Percakapan
          <span class="font-semibold text-brand-text"
            >"{{ pendingDeleteItem.title || 'Percakapan Baru' }}"</span
          >
          akan dihapus dari riwayat Anda.
        </p>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            @click="cancelDelete"
            :disabled="Boolean(deletingId)"
            class="px-3 py-1.5 rounded-lg border border-brand-border text-xs text-brand-text/80 hover:bg-brand-bg transition cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            data-testid="confirm-delete-btn"
            @click="confirmDelete"
            :disabled="Boolean(deletingId)"
            class="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition disabled:opacity-60 cursor-pointer"
          >
            {{ deletingId ? 'Menghapus...' : 'Hapus' }}
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<script>
import { CONVERSATION_TITLE_MAX_LENGTH } from '../services/chatConfig.js'
import { formatConversationTimestamp } from '../utils/chatMessageMapper.js'

export default {
  name: 'ChatSidebarComponent',
  props: {
    isOpen: {
      type: Boolean,
      default: true,
    },
    conversations: {
      type: Array,
      default: () => [],
    },
    activeConversationId: {
      type: String,
      default: null,
    },
    hasMore: {
      type: Boolean,
      default: false,
    },
    isLoading: {
      type: Boolean,
      default: false,
    },
    isLoadingMore: {
      type: Boolean,
      default: false,
    },
    historyError: {
      type: Object,
      default: null,
    },
    isHistoryUnavailable: {
      type: Boolean,
      default: false,
    },
    renamingId: {
      type: String,
      default: null,
    },
    deletingId: {
      type: String,
      default: null,
    },
  },
  emits: [
    'close',
    'newChat',
    'selectConversation',
    'loadMore',
    'retry',
    'renameConversation',
    'deleteConversation',
  ],
  data() {
    return {
      editingId: null,
      editingTitle: '',
      renameValidationError: '',
      pendingDeleteItem: null,
      maxTitleLength: CONVERSATION_TITLE_MAX_LENGTH,
    }
  },
  methods: {
    formatTime(ts) {
      return formatConversationTimestamp(ts)
    },
    handleListScroll(event) {
      const el = event?.target
      if (!el || !this.hasMore || this.isLoadingMore || this.isLoading) return
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      if (distanceFromBottom <= 60) {
        this.$emit('loadMore')
      }
    },
    startRename(item) {
      this.editingId = item.conversation_id
      this.editingTitle = item.title || ''
      this.renameValidationError = ''
      this.$nextTick(() => {
        const inputRef = this.$refs.renameInput
        const inputEl = Array.isArray(inputRef) ? inputRef[0] : inputRef
        inputEl?.focus?.()
        inputEl?.select?.()
      })
    },
    cancelRename() {
      this.editingId = null
      this.editingTitle = ''
      this.renameValidationError = ''
    },
    submitRename(item) {
      const trimmed = (this.editingTitle || '').trim()
      if (!trimmed) {
        this.renameValidationError = 'Judul tidak boleh kosong.'
        return
      }
      if (trimmed.length > this.maxTitleLength) {
        this.renameValidationError = `Maksimal ${this.maxTitleLength} karakter.`
        return
      }
      this.renameValidationError = ''
      this.$emit('renameConversation', {
        conversationId: item.conversation_id,
        title: trimmed,
        done: () => {
          if (this.editingId === item.conversation_id) {
            this.cancelRename()
          }
        },
      })
    },
    requestDelete(item) {
      this.pendingDeleteItem = item
    },
    cancelDelete() {
      this.pendingDeleteItem = null
    },
    confirmDelete() {
      if (!this.pendingDeleteItem) return
      const targetId = this.pendingDeleteItem.conversation_id
      this.$emit('deleteConversation', {
        conversationId: targetId,
        done: () => {
          this.pendingDeleteItem = null
        },
      })
    },
  },
}
</script>
