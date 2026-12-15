import io from 'socket.io-client'
import { CLIENT_TYPE, SOCKET_ACK_TIMEOUT_MS, SOCKET_PATH, SOCKET_URL } from './chatConfig.js'

/**
 * Build Socket.IO auth payload so the gateway can auto-sync during handshake/reconnect
 * and identify the client as web.
 */
export function buildSocketAuthPayload(conversationId, extraAuth = {}) {
  const baseAuth =
    extraAuth && typeof extraAuth === 'object' && !Array.isArray(extraAuth) ? { ...extraAuth } : {}

  if (conversationId) {
    baseAuth.conversation_id = conversationId
  } else {
    delete baseAuth.conversation_id
  }

  baseAuth.client_type = CLIENT_TYPE
  return baseAuth
}

/**
 * Create a managed Socket.IO client wrapper bound to credentials and dynamic conversation auth.
 */
export function createChatSocket({
  url = SOCKET_URL,
  path = SOCKET_PATH,
  getConversationId = null,
  ioFactory = io,
} = {}) {
  let currentAuthConversationId =
    typeof getConversationId === 'function' ? getConversationId() || null : null

  const socket = ioFactory(url, {
    path,
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    auth: (cb) => {
      const latestId =
        typeof getConversationId === 'function'
          ? getConversationId() || null
          : currentAuthConversationId
      cb(buildSocketAuthPayload(latestId))
    },
  })

  function updateAuth(conversationId) {
    currentAuthConversationId = conversationId || null
    if (socket && typeof socket.auth === 'object' && socket.auth !== null) {
      socket.auth.client_type = CLIENT_TYPE
      if (currentAuthConversationId) {
        socket.auth.conversation_id = currentAuthConversationId
      } else {
        delete socket.auth.conversation_id
      }
    }
  }

  function on(event, handler) {
    socket?.on?.(event, handler)
  }

  function off(event, handler) {
    socket?.off?.(event, handler)
  }

  function onManager(event, handler) {
    socket?.io?.on?.(event, handler)
  }

  function offManager(event, handler) {
    socket?.io?.off?.(event, handler)
  }

  function emit(event, payload, ack) {
    if (!socket?.emit) return
    if (typeof ack === 'function') {
      socket.emit(event, payload, ack)
    } else {
      socket.emit(event, payload)
    }
  }

  function emitWithAck(event, payload, timeoutMs = SOCKET_ACK_TIMEOUT_MS) {
    return new Promise((resolve) => {
      if (!socket?.emit || !socket.connected) {
        resolve({ disconnected: true })
        return
      }

      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          resolve({ timedOut: true })
        }
      }, timeoutMs)

      try {
        socket.emit(event, payload, (ackResponse) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(ackResponse ?? {})
        })
      } catch (err) {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve({ error: err?.message || 'Socket emit failed' })
        }
      }
    })
  }

  function connect() {
    socket?.connect?.()
  }

  function disconnect() {
    socket?.disconnect?.()
  }

  function isConnected() {
    return Boolean(socket?.connected)
  }

  function getSocketId() {
    return socket?.id || null
  }

  function getRawSocket() {
    return socket
  }

  return {
    updateAuth,
    on,
    off,
    onManager,
    offManager,
    emit,
    emitWithAck,
    connect,
    disconnect,
    isConnected,
    getSocketId,
    getRawSocket,
  }
}
