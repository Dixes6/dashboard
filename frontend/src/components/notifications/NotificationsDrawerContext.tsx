import { createContext, useContext } from 'react'

export interface NotificationsDrawerContextValue {
  openNotifications: () => void
  pendingRequestsCount: number
  unreadCount: number
}

export const NotificationsDrawerContext = createContext<NotificationsDrawerContextValue>({
  openNotifications: () => {},
  pendingRequestsCount: 0,
  unreadCount: 0,
})

export function useNotificationsDrawer(): NotificationsDrawerContextValue {
  return useContext(NotificationsDrawerContext)
}
