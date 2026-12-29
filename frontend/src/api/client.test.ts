import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient, ApiError } from './client'

describe('apiClient 422 error formatting', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('strips Pydantic v2 "Value error, " prefix from validation messages', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: [
            {
              msg: 'Value error, Укажите корректный username Telegram (5–32 латинских символа, цифры или _) или ссылку https://t.me/...',
            },
          ],
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    await expect(apiClient('/api/settings', { method: 'PUT', body: {} })).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      detail:
        'Укажите корректный username Telegram (5–32 латинских символа, цифры или _) или ссылку https://t.me/...',
    } satisfies Partial<ApiError>)
  })
})
