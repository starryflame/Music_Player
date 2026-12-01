import { useEffect } from 'react'
import type { ReactNode } from 'react'

export interface MenuItem {
  label: string
  onClick: () => void
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  divider?: boolean
}

interface Props {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
}

export default function ContextMenu({ x, y, items, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const close = () => onClose()
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [onClose])

  const style = {
    left: Math.max(8, Math.min(x, window.innerWidth - 220)),
    top: Math.max(8, Math.min(y, window.innerHeight - items.length * 34 - 24))
  }

  return (
    <>
      <div className="popover-mask" onClick={onClose} onContextMenu={(e) => e.preventDefault()} />
      <div className="popover" style={style} onContextMenu={(e) => e.preventDefault()}>
        {items.map((item, i) =>
          item.divider ? (
            <div
              key={'d' + i}
              style={{ height: 1, margin: '5px 6px', background: 'var(--border)' }}
            />
          ) : (
            <button
              key={item.label + i}
              className="popover-item"
              disabled={item.disabled}
              style={item.danger ? { color: 'var(--danger)' } : undefined}
              onClick={() => {
                if (item.disabled) return
                onClose()
                item.onClick()
              }}
            >
              {item.icon}
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.label}
              </span>
            </button>
          )
        )}
      </div>
    </>
  )
}
