import { ApiError } from './client'

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
}

export interface ClientConflictDetail {
  code?: string
  message?: string
}

export function getApiErrorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  if (err.rawDetail && typeof err.rawDetail === 'object' && 'code' in err.rawDetail) {
    const code = (err.rawDetail as ClientConflictDetail).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

/**
 * Изолированный HTTP-клиент для клиентского Mini App (/api/client/*).
 * В отличие от мастерского apiClient, НЕ делает редирект на /login при 401.
 */
export async function clientPortalClient<T>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const { body, headers, ...rest } = options

  const reqHeaders = new Headers(headers)
  let reqBody: BodyInit | null | undefined = undefined

  if (body !== undefined && body !== null) {
    if (typeof body === 'string' || body instanceof FormData || body instanceof URLSearchParams) {
      reqBody = body
    } else {
      if (!reqHeaders.has('Content-Type')) {
        reqHeaders.set('Content-Type', 'application/json')
      }
      reqBody = JSON.stringify(body)
    }
  }

  const response = await fetch(url, {
    credentials: 'include',
    headers: reqHeaders,
    body: reqBody,
    ...rest,
  })

  let responseData: unknown = null
  const contentType = response.headers.get('content-type')
  if (contentType && contentType.includes('application/json')) {
    try {
      responseData = await response.json()
    } catch {
      responseData = null
    }
  } else {
    try {
      responseData = await response.text()
    } catch {
      responseData = null
    }
  }

  if (!response.ok) {
    let detail = 'Произошла ошибка при выполнении запроса'
    let rawDetail: unknown = undefined

    if (responseData && typeof responseData === 'object') {
      const dataObj = responseData as Record<string, unknown>
      rawDetail = dataObj.detail
      if (typeof dataObj.detail === 'string') {
        detail = dataObj.detail
      } else if (dataObj.detail && typeof dataObj.detail === 'object' && !Array.isArray(dataObj.detail)) {
        const objDetail = dataObj.detail as Record<string, unknown>
        if (typeof objDetail.message === 'string' && objDetail.message.trim()) {
          detail = objDetail.message
        }
      } else if (Array.isArray(dataObj.detail)) {
        detail = dataObj.detail
          .map((item) => {
            if (item && typeof item === 'object' && 'msg' in item) {
              return String((item as { msg: unknown }).msg)
            }
            return String(item)
          })
          .join(', ')
      }
    } else if (typeof responseData === 'string' && responseData.trim()) {
      detail = responseData
    }

    throw new ApiError(response.status, detail, rawDetail)
  }

  return responseData as T
}
