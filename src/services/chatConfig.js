/**
 * Configuration constants and structured debug logging for Ulfa Chatbot.
 */

export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3008'
export const SOCKET_PATH = import.meta.env.VITE_SOCKET_PATH || '/ulfa_chatbot/socket.io'

const rawApiBaseUrl = import.meta.env.VITE_API_BASE_URL || SOCKET_URL
export const API_BASE_URL = String(rawApiBaseUrl).replace(/\/+$/, '')

export const CONVERSATION_STORAGE_KEY = 'ulfa_chatbot_conversation_id'
export const CLIENT_TYPE = 'web'
export const CLIENT_TYPE_HEADER = 'X-Client-Type'
export const SYNC_DEFAULT_LIMIT = 50
export const CONVERSATIONS_DEFAULT_LIMIT = 20
export const CONVERSATION_TITLE_MAX_LENGTH = 200
export const SOCKET_ACK_TIMEOUT_MS = 8000

/**
 * Build a consistent structured log context for gateway debugging.
 */
function buildLogPayload(context = {}) {
  const { conversation_id = null, socket_id = null, run_id = null, seq = null, ...rest } = context
  return {
    conversation_id,
    socket_id,
    run_id,
    seq,
    ...rest,
  }
}

export function logChatDebug(event, context = {}) {
  console.debug(`[UlfaChat] ${event}`, buildLogPayload(context))
}

export function logChatWarn(event, context = {}) {
  console.warn(`[UlfaChat] ${event}`, buildLogPayload(context))
}

export function logChatError(event, context = {}) {
  console.error(`[UlfaChat] ${event}`, buildLogPayload(context))
}
