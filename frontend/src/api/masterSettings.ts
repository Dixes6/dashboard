import { useQuery, useMutation } from '@tanstack/react-query'
import { apiClient } from './client'
import type { components } from './schema'

export {
  useSettings,
  useUpdateSettings,
  type SettingResponse,
  type SettingUpdate,
} from './home'

export type VapidPublicKeyResponse = components['schemas']['VapidPublicKeyResponse']
export type PushSubscribeRequest = components['schemas']['PushSubscribeRequest']
export type PushUnsubscribeRequest = components['schemas']['PushUnsubscribeRequest']

export function useVapidPublicKey(enabled = true) {
  return useQuery<VapidPublicKeyResponse>({
    queryKey: ['push', 'vapid-public-key'],
    queryFn: () => apiClient<VapidPublicKeyResponse>('/api/push/vapid-public-key'),
    enabled,
    staleTime: 10 * 60 * 1000,
  })
}

export function usePushSubscribe() {
  return useMutation<{ status: string }, Error, PushSubscribeRequest>({
    mutationFn: (payload) =>
      apiClient<{ status: string }>('/api/push/subscribe', {
        method: 'POST',
        body: payload,
      }),
  })
}

export function usePushUnsubscribe() {
  return useMutation<{ status: string; deleted: boolean }, Error, PushUnsubscribeRequest>({
    mutationFn: (payload) =>
      apiClient<{ status: string; deleted: boolean }>('/api/push/unsubscribe', {
        method: 'POST',
        body: payload,
      }),
  })
}
