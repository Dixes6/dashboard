import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Download, Share2, Sparkles } from 'lucide-react'
import { toBlob } from 'html-to-image'
import { useSettings, type ServiceResponse } from '../../api'
import { getTodayInTimezone } from '../../lib'
import { BottomSheet, Button, EmptyState, Spinner } from '../ui'
import { PriceListPoster } from './PriceListPoster'

export interface PriceListSheetProps {
  isOpen: boolean
  onClose: () => void
  services: ServiceResponse[]
}

interface GeneratedImage {
  blob: Blob
  url: string
}

function checkCanSharePngFile(fileName: string): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false
  }
  try {
    const probeFile = new File([''], fileName, { type: 'image/png' })
    return navigator.canShare({ files: [probeFile] })
  } catch {
    return false
  }
}

async function ensurePosterFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return
  }
  await document.fonts.ready
  await Promise.all([
    document.fonts.load('600 118px "Cormorant"'),
    document.fonts.load('500 41px "Manrope"'),
    document.fonts.load('700 42px "Manrope"'),
  ])
}

const PriceListSheetInner: React.FC<{
  onClose: () => void
  services: ServiceResponse[]
}> = ({ onClose, services }) => {
  const { data: settings } = useSettings()
  const timezone =
    settings?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
  const fileName = `prices-${getTodayInTimezone(timezone)}.png`

  const posterRef = useRef<HTMLDivElement>(null)
  const hasActiveServices = services.length > 0
  const [generated, setGenerated] = useState<GeneratedImage | null>(null)
  const [isGenerating, setIsGenerating] = useState(hasActiveServices)
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [shareError, setShareError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const canShare = checkCanSharePngFile(fileName)

  const generatePoster = useCallback(async (signal: { cancelled: boolean }) => {
    const node = posterRef.current
    if (!node) return

    setIsGenerating(true)
    setGenerateError(null)
    setShareError(null)

    try {
      await ensurePosterFontsLoaded()
      if (signal.cancelled) return

      const exportHeight = Math.max(1350, Math.ceil(node.scrollHeight))
      const blob = await toBlob(node, {
        width: 1080,
        height: exportHeight,
        canvasWidth: 1080,
        canvasHeight: exportHeight,
        pixelRatio: 1,
        skipAutoScale: true,
        preferredFontFormat: 'woff2',
      })

      if (signal.cancelled) return
      if (!blob) {
        throw new Error('Empty blob')
      }

      const url = URL.createObjectURL(blob)
      setGenerated((prev) => {
        if (prev?.url) {
          URL.revokeObjectURL(prev.url)
        }
        return { blob, url }
      })
    } catch {
      if (!signal.cancelled) {
        setGenerateError('Не удалось сформировать картинку-прайс. Попробуйте ещё раз.')
      }
    } finally {
      if (!signal.cancelled) {
        setIsGenerating(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!hasActiveServices) {
      return
    }

    const signal = { cancelled: false }
    const raf = requestAnimationFrame(() => {
      void generatePoster(signal)
    })

    return () => {
      signal.cancelled = true
      cancelAnimationFrame(raf)
    }
  }, [hasActiveServices, services, attempt, generatePoster])

  useEffect(() => {
    return () => {
      if (generated?.url) {
        URL.revokeObjectURL(generated.url)
      }
    }
  }, [generated])

  const handleDownload = () => {
    if (!generated) return
    const link = document.createElement('a')
    link.href = generated.url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const handleShare = async () => {
    if (!generated || !canShare) return
    setShareError(null)
    try {
      const file = new File([generated.blob], fileName, { type: 'image/png' })
      await navigator.share({
        files: [file],
        title: 'Прайс',
      })
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return
      }
      setShareError('Не удалось открыть меню отправки. Попробуйте скачать файл.')
    }
  }

  return (
    <>
      {hasActiveServices ? (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: 0,
            width: '1080px',
            pointerEvents: 'none',
            zIndex: -1,
          }}
        >
          <PriceListPoster ref={posterRef} services={services} />
        </div>
      ) : null}

      {!hasActiveServices ? (
        <div className="py-2 flex flex-col gap-4">
          <EmptyState
            icon={<Sparkles className="w-10 h-10" />}
            title="Нет активных услуг"
            description="Добавьте хотя бы одну активную услугу на странице «Услуги», чтобы сформировать картинку-прайс."
          />
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            className="w-full min-h-[44px]"
          >
            Закрыть
          </Button>
        </div>
      ) : isGenerating && !generated ? (
        <div className="py-12 flex flex-col items-center justify-center gap-3">
          <Spinner size="lg" />
          <span className="text-sm text-muted">Готовим картинку-прайс…</span>
        </div>
      ) : generateError ? (
        <div className="flex flex-col gap-4 py-2">
          <div className="p-4 rounded-btn bg-danger/10 border border-danger/30 text-sm text-danger font-medium text-center">
            {generateError}
          </div>
          <Button
            type="button"
            variant="primary"
            onClick={() => setAttempt((prev) => prev + 1)}
            className="w-full min-h-[48px]"
          >
            Повторить
          </Button>
        </div>
      ) : generated ? (
        <div className="flex flex-col gap-4 pt-1">
          <div className="w-full max-h-[54dvh] overflow-y-auto rounded-card border border-border bg-bg shadow-soft">
            <img
              src={generated.url}
              alt="Превью прайса"
              className="w-full h-auto block"
            />
          </div>

          {shareError ? (
            <p className="text-sm text-danger font-medium text-center">{shareError}</p>
          ) : null}

          <div className="flex flex-col gap-2.5">
            <Button
              type="button"
              variant="primary"
              onClick={handleDownload}
              className="w-full min-h-[48px]"
            >
              <span className="inline-flex items-center gap-2">
                <Download className="w-4 h-4 shrink-0" />
                <span>Скачать</span>
              </span>
            </Button>

            {canShare ? (
              <Button
                type="button"
                variant="secondary"
                onClick={handleShare}
                className="w-full min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>Поделиться</span>
                </span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  )
}

export const PriceListSheet: React.FC<PriceListSheetProps> = ({
  isOpen,
  onClose,
  services,
}) => {
  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Прайс-картинка"
      className="max-h-[92dvh]"
    >
      {isOpen ? (
        <PriceListSheetInner
          key={services.map((s) => `${s.id}-${s.name}-${s.price}`).join('|')}
          onClose={onClose}
          services={services}
        />
      ) : null}
    </BottomSheet>
  )
}
