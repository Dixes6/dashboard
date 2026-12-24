import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ApiError } from './client'
import { clientPortalClient } from './clientPortalClient'
import type { components } from './schema'

export type ClientConfigResponse = components['schemas']['ClientConfigResponse']
export type TelegramAuthRequest = components['schemas']['TelegramAuthRequest']
export type ClientProfileResponse = components['schemas']['ClientProfileResponse']
export type ClientProfileUpdateRequest = components['schemas']['ClientProfileUpdateRequest']
export type ClientServiceResponse = components['schemas']['ClientServiceResponse']
export type SlotItemResponse = components['schemas']['SlotItemResponse']
export type SlotDayResponse = components['schemas']['SlotDayResponse']
export type ClientSlotsResponse = components['schemas']['ClientSlotsResponse']
export type ClientBookingServiceResponse = components['schemas']['ClientBookingServiceResponse']
export type ClientBookingItemResponse = components['schemas']['ClientBookingItemResponse']
export type ClientBookingsResponse = components['schemas']['ClientBookingsResponse']
export type ClientBookingRequestCreate = components['schemas']['ClientBookingRequestCreate']

export const clientPortalKeys = {
  all: ['client'] as const,
  config: () => ['client', 'config'] as const,
  me: () => ['client', 'me'] as const,
  services: () => ['client', 'services'] as const,
  slots: (serviceIds: number[], dateFrom: string, dateTo: string) =>
    ['client', 'slots', serviceIds, dateFrom, dateTo] as const,
  bookings: () => ['client', 'bookings'] as const,
}

export function fetchClientConfig(): Promise<ClientConfigResponse> {
  return clientPortalClient<ClientConfigResponse>('/api/client/config')
}

export function fetchClientMe(): Promise<ClientProfileResponse> {
  return clientPortalClient<ClientProfileResponse>('/api/client/me')
}

export function authClientTelegram(payload: TelegramAuthRequest): Promise<ClientProfileResponse> {
  return clientPortalClient<ClientProfileResponse>('/api/client/auth/telegram', {
    method: 'POST',
    body: payload,
  })
}

export function logoutClient(): Promise<{ status: string }> {
  return clientPortalClient<{ status: string }>('/api/client/auth/logout', {
    method: 'POST',
  })
}

export function updateClientProfile(
  payload: ClientProfileUpdateRequest,
): Promise<ClientProfileResponse> {
  return clientPortalClient<ClientProfileResponse>('/api/client/me', {
    method: 'PATCH',
    body: payload,
  })
}

export function fetchClientServices(): Promise<ClientServiceResponse[]> {
  return clientPortalClient<ClientServiceResponse[]>('/api/client/services')
}

export function fetchClientSlots(
  serviceIds: number[],
  dateFrom: string,
  dateTo: string,
): Promise<ClientSlotsResponse> {
  const params = new URLSearchParams()
  for (const id of serviceIds) {
    params.append('service_ids', String(id))
  }
  params.set('date_from', dateFrom)
  params.set('date_to', dateTo)
  return clientPortalClient<ClientSlotsResponse>(`/api/client/slots?${params.toString()}`)
}

export function fetchClientBookings(): Promise<ClientBookingsResponse> {
  return clientPortalClient<ClientBookingsResponse>('/api/client/bookings')
}

export function createBookingRequest(
  payload: ClientBookingRequestCreate,
): Promise<ClientBookingItemResponse> {
  return clientPortalClient<ClientBookingItemResponse>('/api/client/booking-requests', {
    method: 'POST',
    body: payload,
  })
}

export function cancelBookingRequest(requestId: number): Promise<ClientBookingItemResponse> {
  return clientPortalClient<ClientBookingItemResponse>(
    `/api/client/booking-requests/${requestId}/cancel`,
    { method: 'POST' },
  )
}

export function cancelClientAppointment(
  appointmentId: number,
): Promise<ClientBookingItemResponse> {
  return clientPortalClient<ClientBookingItemResponse>(
    `/api/client/appointments/${appointmentId}/cancel`,
    { method: 'POST' },
  )
}

export function useClientConfig() {
  return useQuery<ClientConfigResponse>({
    queryKey: clientPortalKeys.config(),
    queryFn: fetchClientConfig,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  })
}

export function useClientMe() {
  return useQuery<ClientProfileResponse, ApiError>({
    queryKey: clientPortalKeys.me(),
    queryFn: fetchClientMe,
    retry: false,
    staleTime: 60 * 1000,
  })
}

export function useTelegramAuth() {
  const queryClient = useQueryClient()

  return useMutation<ClientProfileResponse, ApiError, TelegramAuthRequest>({
    mutationFn: authClientTelegram,
    onSuccess: (profile) => {
      queryClient.setQueryData(clientPortalKeys.me(), profile)
    },
  })
}

export function useClientLogout() {
  const queryClient = useQueryClient()

  return useMutation<{ status: string }, ApiError, void>({
    mutationFn: logoutClient,
    onSettled: () => {
      queryClient.removeQueries({ queryKey: ['client', 'services'] })
      queryClient.removeQueries({ queryKey: ['client', 'slots'] })
      queryClient.removeQueries({ queryKey: ['client', 'bookings'] })
      queryClient.setQueryData(clientPortalKeys.me(), undefined)
      queryClient.invalidateQueries({ queryKey: clientPortalKeys.me() })
    },
  })
}

export function useUpdateClientProfile() {
  const queryClient = useQueryClient()

  return useMutation<ClientProfileResponse, ApiError, ClientProfileUpdateRequest>({
    mutationFn: updateClientProfile,
    onSuccess: (profile) => {
      queryClient.setQueryData(clientPortalKeys.me(), profile)
    },
  })
}

export function useClientServices(enabled = true) {
  return useQuery<ClientServiceResponse[], ApiError>({
    queryKey: clientPortalKeys.services(),
    queryFn: fetchClientServices,
    enabled,
    staleTime: 2 * 60 * 1000,
  })
}

export function useClientSlots(
  serviceIds: number[],
  dateFrom: string,
  dateTo: string,
  enabled = true,
) {
  const hasValidParams = serviceIds.length > 0 && Boolean(dateFrom) && Boolean(dateTo)
  return useQuery<ClientSlotsResponse, ApiError>({
    queryKey: clientPortalKeys.slots(serviceIds, dateFrom, dateTo),
    queryFn: () => fetchClientSlots(serviceIds, dateFrom, dateTo),
    enabled: enabled && hasValidParams,
    staleTime: 30 * 1000,
  })
}

export function useClientBookings(enabled = true) {
  return useQuery<ClientBookingsResponse, ApiError>({
    queryKey: clientPortalKeys.bookings(),
    queryFn: fetchClientBookings,
    enabled,
  })
}

export function useCreateBookingRequest() {
  const queryClient = useQueryClient()

  return useMutation<ClientBookingItemResponse, ApiError, ClientBookingRequestCreate>({
    mutationFn: createBookingRequest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientPortalKeys.bookings() })
      queryClient.invalidateQueries({ queryKey: ['client', 'slots'] })
    },
    onError: (err) => {
      if (err.status === 409) {
        queryClient.invalidateQueries({ queryKey: ['client', 'slots'] })
      }
    },
  })
}

export function useCancelBookingRequest() {
  const queryClient = useQueryClient()

  return useMutation<ClientBookingItemResponse, ApiError, number>({
    mutationFn: cancelBookingRequest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientPortalKeys.bookings() })
      queryClient.invalidateQueries({ queryKey: ['client', 'slots'] })
    },
  })
}

export function useCancelClientAppointment() {
  const queryClient = useQueryClient()

  return useMutation<ClientBookingItemResponse, ApiError, number>({
    mutationFn: cancelClientAppointment,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientPortalKeys.bookings() })
      queryClient.invalidateQueries({ queryKey: ['client', 'slots'] })
    },
  })
}
