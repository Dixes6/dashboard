export interface BookingStatusMeta {
  label: string
  className: string
}

const BOOKING_STATUS_MAP: Record<string, BookingStatusMeta> = {
  pending: {
    label: 'Ожидает подтверждения',
    className: 'bg-accent/15 text-text border-accent/40',
  },
  scheduled: {
    label: 'Запланирована',
    className: 'bg-primary-soft text-primary-ink border-primary/30',
  },
  confirmed: {
    label: 'Подтверждена',
    className: 'bg-primary-soft text-primary-ink border-primary/30',
  },
  completed: {
    label: 'Состоялась',
    className: 'bg-success-soft text-success-ink border-success/30',
  },
  cancelled: {
    label: 'Отменена',
    className: 'bg-bg text-muted border-border',
  },
  rejected: {
    label: 'Отклонена',
    className: 'bg-danger/10 text-danger border-danger/30',
  },
  no_show: {
    label: 'Не состоялась',
    className: 'bg-bg text-muted border-border',
  },
}

export function getBookingStatusMeta(status: string): BookingStatusMeta {
  return (
    BOOKING_STATUS_MAP[status] ?? {
      label: status,
      className: 'bg-bg text-muted border-border',
    }
  )
}
