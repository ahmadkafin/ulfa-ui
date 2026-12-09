<template>
  <div class="chat-input-area">
    <form @submit.prevent="submitMessage" class="flex gap-2 items-center">
      <input
        type="text"
        :placeholder="placeholderText"
        class="chat-box-input disabled:opacity-60 disabled:cursor-not-allowed"
        v-model="inputValue"
        :disabled="isTyping"
      />
      <button
        type="submit"
        class="btn-send-chat disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
        :disabled="!inputValue.trim() || isTyping"
      >
        <!-- Spinner Icon saat AI Streaming -->
        <svg
          v-if="isTyping"
          class="w-5 h-5 animate-spin text-black"
          xmlns="http://www.w3.org/2000/svg"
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

        <!-- Send Icon saat Siap Kirim (Arrow Up Slim) -->
        <svg
          v-else
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          stroke-width="2"
          stroke="currentColor"
          class="w-5 h-5"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 19.5V4.5m0 0-6 6m6-6 6 6" />
        </svg>
      </button>
    </form>
    <div class="text-center mt-2">
      <p class="text-[11px] text-brand-text/50 font-normal select-none">
        AI bisa membuat kesalahan. Periksa kembali untuk memastikan keakuratannya.
      </p>
    </div>
  </div>
</template>

<script>
export default {
  name: 'ChatInputComponent',
  props: {
    isTyping: {
      type: Boolean,
      default: false,
    },
    isConnected: {
      type: Boolean,
      default: true,
    },
    modelValue: {
      type: String,
      default: undefined,
    },
  },
  emits: ['sendMessage', 'update:modelValue'],
  data() {
    return {
      localMessage: '',
    }
  },
  computed: {
    inputValue: {
      get() {
        return this.modelValue !== undefined ? this.modelValue : this.localMessage
      },
      set(val) {
        if (this.modelValue !== undefined) {
          this.$emit('update:modelValue', val)
        } else {
          this.localMessage = val
        }
      },
    },
    placeholderText() {
      if (this.isTyping) return 'Ulfa sedang merespons...'
      if (!this.isConnected) return 'Koneksi terputus, pesan akan menunggu koneksi...'
      return 'Tulis pesan ke Ulfa...'
    },
  },
  methods: {
    submitMessage() {
      const value = this.inputValue
      if (!value.trim() || this.isTyping) return
      this.$emit('sendMessage', value)
      if (this.modelValue === undefined) {
        this.localMessage = ''
      }
    },
  },
}
</script>
