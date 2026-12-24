import React from 'react'
import { MessageCircle, Send } from 'lucide-react'
import {
  buildTelegramContactUrl,
  buildWhatsAppContactUrl,
  openExternalUrl,
  openTelegramUrl,
} from '../../lib/telegramWebApp'
import { Card } from '../ui'

export interface ClientContactBlockProps {
  masterTelegram?: string | null
  masterWhatsapp?: string | null
}

export const ClientContactBlock: React.FC<ClientContactBlockProps> = ({
  masterTelegram,
  masterWhatsapp,
}) => {
  const telegramUrl = buildTelegramContactUrl(masterTelegram)
  const whatsappUrl = buildWhatsAppContactUrl(masterWhatsapp)

  if (!telegramUrl && !whatsappUrl) {
    return null
  }

  const hasBoth = Boolean(telegramUrl && whatsappUrl)

  return (
    <Card className="p-4 flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-heading text-xl font-semibold text-text">Связаться с мастером</h3>
        <p className="text-sm text-muted">
          Если нужно уточнить детали дизайна или перенести визит — напишите мастеру.
        </p>
      </div>

      <div className={hasBoth ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
        {telegramUrl ? (
          <button
            type="button"
            onClick={() => openTelegramUrl(telegramUrl)}
            className="min-h-[44px] h-11 px-3 rounded-btn border border-accent/50 bg-accent/15 text-text text-sm font-semibold flex items-center justify-center gap-2 hover:bg-accent/25 transition-colors cursor-pointer"
          >
            <Send className="w-4 h-4 shrink-0 text-text" />
            <span>Telegram</span>
          </button>
        ) : null}

        {whatsappUrl ? (
          <button
            type="button"
            onClick={() => openExternalUrl(whatsappUrl)}
            className="min-h-[44px] h-11 px-3 rounded-btn border border-success/30 bg-success-soft text-success-ink text-sm font-semibold flex items-center justify-center gap-2 hover:bg-success/20 transition-colors cursor-pointer"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>WhatsApp</span>
          </button>
        ) : null}
      </div>
    </Card>
  )
}
