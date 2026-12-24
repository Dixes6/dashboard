import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiClient } from './client'
import { NeedsConfirmationError, type NeedsConfirmationDetail } from './appointments'
import type { components } from './schema'

export type MasterBookingRequestResponse = components['schemas']['MasterBookingRequestResponse']
export type ApproveBookingRequest = components['schemas']['ApproveBookingRequest']
export type ApproveBookingRequestResponse = components['schemas']['ApproveBookingRequestResponse']
export type ApproveNewClientData = components['schemas']['ApproveNewClientData']
export type RejectBookingRequest = components['schemas']['RejectBookingRequest']
export type ClientMatchInfo = components['schemas']['ClientMatchInfo']
export type MasterClientBrief = components['schemas']['MasterClientBrief']
export type MasterNotificationResponse = components['schemas']['MasterNotificationResponse']
export type NotificationsSummaryResponse = components['schemas']['NotificationsSummaryResponse']
export type NotificationsListResponse = components['schemas']['NotificationsListResponse']
export type MarkAllNotificationsReadResponse =
  components['schemas']['MarkAllNotificationsReadResponse']

export const masterNotificationKeys = {
  summary: ['notifications', 'summary'] as const,
  list: (unreadOnly = false) => ['notifications', 'list', { unreadOnly }] as const,
  bookingRequests: (status?: string) => ['booking-requests', { status: status ?? 'all' }] as const,
}

function parseApiConflictMessage(err: ApiError): string {
  if (err.rawDetail && typeof err.rawDetail === 'object' && 'message' in err.rawDetail) {
    const message = (err.rawDetail as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) {
      return message
    }
  }
  return err.detail
}

function isNeedsConfirmationDetail(raw: unknown): raw is NeedsConfirmationDetail {
  if (!raw || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  return obj.code === 'needs_confirmation' && Array.isArray(obj.warnings)
}

export function useNotificationsSummary() {
  return useQuery<NotificationsSummaryResponse>({
    queryKey: masterNotificationKeys.summary,
    queryFn: () => apiClient<NotificationsSummaryResponse>('/api/notifications/summary'),
    refetchInterval: 45_000,
    staleTime: 15_000,
  })
}

export function useNotifications(options?: { unreadOnly?: boolean; limit?: number; enabled?: boolean }) {
  const unreadOnly = options?.unreadOnly ?? false
  const limit = options?.limit ?? 50
  const params = new URLSearchParams()
  if (unreadOnly) params.set('unread_only', 'true')
  params.set('limit', String(limit))

  return useQuery<NotificationsListResponse>({
    queryKey: masterNotificationKeys.list(unreadOnly),
    queryFn: () => apiClient<NotificationsListResponse>(`/api/notifications?${params.toString()}`),
    enabled: options?.enabled,
  })
}

export function useBookingRequests(status?: string, options?: { enabled?: boolean }) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : ''
  return useQuery<MasterBookingRequestResponse[]>({
    queryKey: masterNotificationKeys.bookingRequests(status),
    queryFn: () => apiClient<MasterBookingRequestResponse[]>(`/api/booking-requests${qs}`),
    enabled: options?.enabled,
  })
}

export interface ApproveBookingRequestParams {
  id: number
  payload: ApproveBookingRequest
}

export function useApproveBookingRequest() {
  const queryClient = useQueryClient()

  return useMutation<ApproveBookingRequestResponse, Error, ApproveBookingRequestParams>({
    mutationFn: async ({ id, payload }) => {
      try {
        return await apiClient<ApproveBookingRequestResponse>(
          `/api/booking-requests/${id}/approve`,
          {
            method: 'POST',
            body: payload,
          },
        )
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          if (isNeedsConfirmationDetail(err.rawDetail)) {
            throw new NeedsConfirmationError(err.rawDetail)
          }
          throw new ApiError(err.status, parseApiConflictMessage(err), err.rawDetail)
        }
        throw err
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
      queryClient.invalidateQueries({ queryKey: ['booking-requests'] })
      queryClient.invalidateQueries({ queryKey: ['appointments'] })
      queryClient.invalidateQueries({ queryKey: ['clients'] })
      queryClient.invalidateQueries({ queryKey: ['day'] })
      queryClient.invalidateQueries({ queryKey: ['days'] })
      queryClient.invalidateQueries({ queryKey: ['calendar'] })
    },
  })
}

export interface RejectBookingRequestParams {
  id: number
  payload: RejectBookingRequest
}

export function useRejectBookingRequest() {
  const queryClient = useQueryClient()

  return useMutation<MasterBookingRequestResponse, Error, RejectBookingRequestParams>({
    mutationFn: async ({ id, payload }) => {
      try {
        return await apiClient<MasterBookingRequestResponse>(
          `/api/booking-requests/${id}/reject`,
          {
            method: 'POST',
            body: payload,
          },
        )
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          throw new ApiError(err.status, parseApiConflictMessage(err), err.rawDetail)
        }
        throw err
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
      queryClient.invalidateQueries({ queryKey: ['booking-requests'] })
    },
  })
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient()

  return useMutation<MasterNotificationResponse, Error, number>({
    mutationFn: (notificationId) =>
      apiClient<MasterNotificationResponse>(`/api/notifications/${notificationId}/read`, {
        method: 'POST',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
    },
  })
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient()

  return useMutation<MarkAllNotificationsReadResponse, Error, void>({
    mutationFn: () =>
      apiClient<MarkAllNotificationsReadResponse>('/api/notifications/read-all', {
        method: 'POST',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
    },
  })
}
