import { describe, it, expect, vi } from 'vitest'
import {
  deleteConversation,
  downloadChatExport,
  fetchConversations,
  fetchConversationSync,
  fetchOlderMessages,
  renameConversation,
} from '../services/chatApi.js'

function createJsonResponse({ ok = true, status = 200, body = {} }) {
  return {
    ok,
    status,
    headers: {
      get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: vi.fn().mockResolvedValue(body),
  }
}

describe('chatApi', () => {
  it('fetchConversations calls GET /api/conversations with credentials and optional cursor', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      createJsonResponse({
        body: {
          success: true,
          data: {
            items: [{ conversation_id: 'c1', title: 'Test' }],
            has_more: true,
            next_cursor: 'cur-2',
          },
        },
      }),
    )

    const res = await fetchConversations({
      limit: 20,
      cursor: 'cur-1',
      baseUrl: 'https://gw.example.com/',
      fetchFn,
    })

    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/conversations?limit=20&cursor=cur-1',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({
          'X-Client-Type': 'web',
        }),
      }),
    )
    expect(res).toEqual({
      items: [{ conversation_id: 'c1', title: 'Test' }],
      has_more: true,
      next_cursor: 'cur-2',
    })
  })

  it('fetchConversationSync unwraps { success: true, data } and sends after_message_id', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      createJsonResponse({
        body: {
          success: true,
          data: {
            conversation_id: 'conv-1',
            title: 'Pipa SOR 1',
            status: 'completed',
            active_run: null,
            messages: [{ id: 'm-2', role: 'assistant', content: 'OK' }],
            has_more_messages: false,
          },
        },
      }),
    )

    const data = await fetchConversationSync('conv-1', {
      afterMessageId: 'm-1',
      limit: 50,
      baseUrl: 'https://gw.example.com',
      fetchFn,
    })

    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/conversations/conv-1/sync?limit=50&after_message_id=m-1',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-Client-Type': 'web' }),
      }),
    )
    expect(data.conversation_id).toBe('conv-1')
    expect(data.title).toBe('Pipa SOR 1')
    expect(data.messages).toHaveLength(1)
  })

  it('fetchOlderMessages calls GET /api/conversations/:id/messages with before_message_id', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      createJsonResponse({
        body: {
          success: true,
          data: {
            conversation_id: 'conv-1',
            title: 'Pipa SOR 1',
            messages: [{ id: 'm-0', role: 'user', content: 'Pertanyaan awal' }],
            has_more: false,
            next_before_message_id: null,
          },
        },
      }),
    )

    const res = await fetchOlderMessages('conv-1', {
      beforeMessageId: 'm-1',
      limit: 50,
      baseUrl: 'https://gw.example.com',
      fetchFn,
    })

    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/conversations/conv-1/messages?before_message_id=m-1&limit=50',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-Client-Type': 'web' }),
      }),
    )
    expect(res.messages).toHaveLength(1)
    expect(res.has_more).toBe(false)
  })

  it('renameConversation sends PATCH with trimmed title and validates 1..200 chars', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      createJsonResponse({
        body: {
          success: true,
          data: {
            conversation_id: 'conv-1',
            title: 'Judul Baru',
            updated_at: '2026-12-09T03:00:00Z',
          },
        },
      }),
    )

    const res = await renameConversation('conv-1', '  Judul Baru  ', {
      baseUrl: 'https://gw.example.com',
      fetchFn,
    })

    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/conversations/conv-1',
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-Client-Type': 'web',
        }),
        body: JSON.stringify({ title: 'Judul Baru' }),
      }),
    )
    expect(res.title).toBe('Judul Baru')

    await expect(renameConversation('conv-1', '   ', { fetchFn })).rejects.toMatchObject({
      code: 'INVALID_PAYLOAD',
    })
    await expect(
      renameConversation('conv-1', 'a'.repeat(201), { fetchFn }),
    ).rejects.toMatchObject({
      code: 'INVALID_PAYLOAD',
    })
  })

  it('deleteConversation sends DELETE and maps 409 CONVERSATION_BUSY and 503 HISTORY_UNAVAILABLE', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        createJsonResponse({
          body: {
            success: true,
            data: { conversation_id: 'conv-1', deleted: true, deleted_at: '2026-12-09T03:00:00Z' },
          },
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          ok: false,
          status: 409,
          body: { success: false, code: 'CONVERSATION_BUSY', message: 'Sedang streaming' },
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          ok: false,
          status: 503,
          body: { success: false, code: 'HISTORY_UNAVAILABLE', message: 'DB down' },
        }),
      )

    const deleted = await deleteConversation('conv-1', {
      baseUrl: 'https://gw.example.com',
      fetchFn,
    })
    expect(deleted.deleted).toBe(true)
    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/conversations/conv-1',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-Client-Type': 'web' }),
      }),
    )

    await expect(
      deleteConversation('conv-1', { baseUrl: 'https://gw.example.com', fetchFn }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'CONVERSATION_BUSY',
    })

    await expect(
      fetchConversations({ baseUrl: 'https://gw.example.com', fetchFn }),
    ).rejects.toMatchObject({
      status: 503,
      code: 'HISTORY_UNAVAILABLE',
    })
  })

  it('downloadChatExport sends credentials and X-Client-Type: web header', async () => {
    const fakeBlob = new Blob(['id,name\n1,Pipa'], { type: 'text/csv' })
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name) =>
          name.toLowerCase() === 'content-disposition' ? 'attachment; filename="aset.csv"' : null,
      },
      blob: vi.fn().mockResolvedValue(fakeBlob),
    })

    const res = await downloadChatExport('exp-123', {
      baseUrl: 'https://gw.example.com',
      fetchFn,
    })

    expect(fetchFn).toHaveBeenCalledWith(
      'https://gw.example.com/api/chat/export/exp-123',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-Client-Type': 'web' }),
      }),
    )
    expect(res.filename).toBe('aset.csv')
    expect(res.blob).toBe(fakeBlob)
  })
})
