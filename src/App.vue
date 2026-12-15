<template>
  <div class="window-wrapper">
    <!-- Mobile Sidebar Backdrop -->
    <div
      v-if="isSidebarOpen"
      @click="isSidebarOpen = false"
      class="fixed inset-0 bg-black/50 z-20 md:hidden"
      aria-hidden="true"
    ></div>

    <ChatSidebarComponent
      :isOpen="isSidebarOpen"
      :conversations="conversations"
      :activeConversationId="conversationId"
      :hasMore="hasMoreConversations"
      :isLoading="isLoadingConversations"
      :isLoadingMore="isLoadingMoreConversations"
      :historyError="historyError"
      :isHistoryUnavailable="isHistoryUnavailable"
      :renamingId="renamingConversationId"
      :deletingId="deletingConversationId"
      @close="isSidebarOpen = false"
      @newChat="handleNewChat"
      @selectConversation="handleSelectConversation"
      @loadMore="loadMoreConversations"
      @retry="loadConversations()"
      @renameConversation="handleRenameConversation"
      @deleteConversation="handleDeleteConversation"
    />

    <div class="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
      <ChatHeaderComponent
        :isConnected="isConnected"
        :connectionStatus="connectionStatus"
        :conversationTitle="conversationTitle"
        :isSidebarOpen="isSidebarOpen"
        @newChat="handleNewChat"
        @toggleSidebar="isSidebarOpen = !isSidebarOpen"
      />

      <ChatBodyComponent
        :messages="messages"
        :streamingMessage="streamingMessage"
        :quickPrompts="quickPrompts"
        :downloadingExportId="downloadingExportId"
        :hasMoreMessages="hasMoreMessages"
        :isLoadingOlderMessages="isLoadingOlderMessages"
        :isLoadingConversation="isLoadingConversation"
        :conversationId="conversationId"
        :userName="userName"
        @selectPrompt="handleQuickPrompt"
        @downloadExport="handleDownloadExport"
        @toggleSteps="handleToggleSteps"
        @loadOlderMessages="loadOlderMessages"
      />

      <!-- Dismissible Notification Banner -->
      <div
        v-if="notification"
        role="alert"
        class="mx-3 mb-2 px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 shrink-0"
        :class="notificationBannerClass"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="shrink-0">{{ notificationIcon }}</span>
          <span class="truncate sm:whitespace-normal font-medium">{{ notification.message }}</span>
        </div>
        <button
          type="button"
          @click="dismissNotification"
          class="shrink-0 opacity-70 hover:opacity-100 p-0.5 rounded cursor-pointer"
          aria-label="Tutup notifikasi"
        >
          <svg
            class="w-4 h-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <ChatInputComponent
        v-model="draftMessage"
        :isTyping="isTyping"
        :isConnected="isConnected"
        @sendMessage="handleSendMessage"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import ChatBodyComponent from './components/ChatBody.component.vue'
import ChatHeaderComponent from './components/ChatHeader.component.vue'
import ChatInputComponent from './components/ChatInput.component.vue'
import ChatSidebarComponent from './components/ChatSidebar.component.vue'
import { useChatConversation } from './composables/useChatConversation.js'
import { downloadChatExport, triggerBlobDownload } from './services/chatApi.js'
import { logChatError } from './services/chatConfig.js'
import { getUserNameFromCookie } from './utils/userCookie.js'

const quickPrompts = [
  'Bagaimana cara login digio?',
  'Bagaimana cara registrasi akun baru?',
  'Bagaimana kondisi pipa di wilayah SOR 1?',
]

function getDefaultSidebarOpen() {
  if (typeof window === 'undefined') return true
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 768px)').matches
  }
  return typeof window.innerWidth === 'number' ? window.innerWidth >= 768 : true
}

const isSidebarOpen = ref(getDefaultSidebarOpen())
const draftMessage = ref('')
const downloadingExportId = ref(null)
const userName = ref(getUserNameFromCookie())

function refreshUserName() {
  userName.value = getUserNameFromCookie()
}

const {
  conversationId,
  conversationTitle,
  messages,
  hasMoreMessages,
  isLoadingOlderMessages,
  isLoadingConversation,
  streamingMessage,
  isConnected,
  connectionStatus,
  isTyping,
  notification,
  conversations,
  hasMoreConversations,
  isLoadingConversations,
  isLoadingMoreConversations,
  historyError,
  isHistoryUnavailable,
  renamingConversationId,
  deletingConversationId,
  init,
  dispose,
  sendMessage,
  startNewChat,
  selectConversation,
  loadOlderMessages,
  loadConversations,
  loadMoreConversations,
  renameConversationById,
  deleteConversationById,
  dismissNotification,
  setNotification,
  setActiveStepsShow,
} = useChatConversation()

const notificationBannerClass = computed(() => {
  switch (notification.value?.type) {
    case 'warning':
      return 'border-amber-500/40 bg-amber-950/35 text-amber-200'
    case 'info':
      return 'border-sky-500/40 bg-sky-950/35 text-sky-200'
    default:
      return 'border-rose-500/40 bg-rose-950/35 text-rose-200'
  }
})

const notificationIcon = computed(() => {
  switch (notification.value?.type) {
    case 'warning':
      return '⚠️'
    case 'info':
      return 'ℹ️'
    default:
      return '⛔'
  }
})

function closeSidebarOnCompactViewport() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (!window.matchMedia('(min-width: 768px)').matches) {
      isSidebarOpen.value = false
    }
  }
}

function handleSendMessage(text) {
  const sent = sendMessage(text)
  if (sent) {
    draftMessage.value = ''
  }
}

function handleQuickPrompt(prompt) {
  sendMessage(prompt)
}

function handleNewChat() {
  draftMessage.value = ''
  startNewChat()
  closeSidebarOnCompactViewport()
}

function handleSelectConversation(targetConversationId) {
  draftMessage.value = ''
  selectConversation(targetConversationId)
  closeSidebarOnCompactViewport()
}

async function handleRenameConversation({ conversationId: targetId, title, done }) {
  const result = await renameConversationById(targetId, title)
  if (result?.ok) {
    done?.()
  }
}

async function handleDeleteConversation({ conversationId: targetId, done }) {
  await deleteConversationById(targetId)
  done?.()
}

function handleToggleSteps({ id, visible }) {
  if (streamingMessage.value && streamingMessage.value.id === id) {
    setActiveStepsShow(visible)
  }
}

async function handleDownloadExport(exportId) {
  if (!exportId || downloadingExportId.value) return
  downloadingExportId.value = exportId
  try {
    const { blob, filename } = await downloadChatExport(exportId)
    triggerBlobDownload(blob, filename)
  } catch (err) {
    logChatError('Export download failed', {
      conversation_id: conversationId.value,
      export_id: exportId,
      code: err?.code,
      status: err?.status,
      error: err?.message,
    })

    const isAuthErr = err?.code === 'UNAUTHORIZED' || err?.code === 'FORBIDDEN'
    setNotification({
      type: 'error',
      code: err?.code || 'EXPORT_ERROR',
      message: isAuthErr
        ? 'Sesi Anda telah habis atau tidak memiliki izin untuk mengunduh file ini.'
        : err?.message || 'Gagal mengunduh file export.',
    })
  } finally {
    downloadingExportId.value = null
  }
}

watch(isConnected, (connected) => {
  if (connected) {
    refreshUserName()
  }
})

watch(
  () => conversations.value.length,
  () => {
    refreshUserName()
  },
)

function handleVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    refreshUserName()
  }
}

onMounted(() => {
  refreshUserName()
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', refreshUserName)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  init()
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', refreshUserName)
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  dispose()
})
</script>
