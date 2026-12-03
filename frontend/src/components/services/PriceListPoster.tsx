import { forwardRef } from 'react'
import type { ServiceResponse } from '../../api'
import { formatMoney } from '../../lib'

export interface PriceListPosterProps {
  services: Pick<ServiceResponse, 'id' | 'name' | 'price'>[]
}

export const PriceListPoster = forwardRef<HTMLDivElement, PriceListPosterProps>(
  ({ services }, ref) => {
    return (
      <div
        ref={ref}
        style={{
          position: 'relative',
          width: '1080px',
          minHeight: '1350px',
          boxSizing: 'border-box',
          backgroundColor: 'var(--bg)',
          color: 'var(--text)',
          fontFamily: "'Manrope', sans-serif",
          padding: '104px 80px 80px 80px',
          overflow: 'hidden',
        }}
      >
        {/* Декоративный круг в правом верхнем углу, не влияет на высоту */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '-140px',
            right: '-140px',
            width: '490px',
            height: '490px',
            borderRadius: '9999px',
            backgroundColor: 'var(--primary-soft)',
            pointerEvents: 'none',
          }}
        />

        {/* Заголовок и короткая акцентная линия */}
        <div style={{ position: 'relative', zIndex: 1 }}>
          <h1
            style={{
              fontFamily: "'Cormorant', serif",
              fontWeight: 600,
              fontSize: '118px',
              lineHeight: 1.05,
              color: 'var(--text)',
              margin: 0,
            }}
          >
            Прайс
          </h1>
          <div
            style={{
              width: '160px',
              height: '4px',
              backgroundColor: 'var(--primary)',
              borderRadius: '9999px',
              marginTop: '28px',
              marginBottom: '56px',
            }}
          />
        </div>

        {/* Список активных услуг (только название и цена) */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {services.map((service, index) => (
            <div
              key={service.id}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: '40px',
                paddingTop: '23px',
                paddingBottom: '23px',
                borderBottom: index < services.length - 1 ? '2px solid var(--border)' : 'none',
              }}
            >
              <span
                style={{
                  fontFamily: "'Manrope', sans-serif",
                  fontWeight: 500,
                  fontSize: '41px',
                  lineHeight: 1.28,
                  color: 'var(--text)',
                  flex: '1 1 auto',
                  minWidth: 0,
                  overflowWrap: 'break-word',
                }}
              >
                {service.name}
              </span>
              <span
                style={{
                  fontFamily: "'Manrope', sans-serif",
                  fontWeight: 700,
                  fontSize: '42px',
                  lineHeight: 1.25,
                  color: 'var(--primary-ink)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatMoney(service.price)}
              </span>
            </div>
          ))}
        </div>
      </div>
    )
  },
)

PriceListPoster.displayName = 'PriceListPoster'
