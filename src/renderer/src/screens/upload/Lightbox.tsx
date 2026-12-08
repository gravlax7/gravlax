import { Show, createEffect, createSignal, onSettled } from 'solid-js'
import { Button, IconButton, ariaBool } from '../../ui'
import { spectralUrl } from './pathUtil'

export function Lightbox(props: {
  images: Array<{ src: string; label: string }>
  index: number
  onClose: () => void
  onChangeIndex: (index: number) => void
}) {
  const [zoomed, setZoomed] = createSignal(false)
  const [dragging, setDragging] = createSignal(false)
  let scrollEl: HTMLDivElement | undefined
  let drag: {
    pointerId: number
    x: number
    y: number
    left: number
    top: number
    captured: boolean
  } | null = null

  createEffect(
    () => [props.index, zoomed()] as const,
    () => {
      drag = null
      setDragging(false)
      if (scrollEl) {
        scrollEl.scrollLeft = 0
        scrollEl.scrollTop = 0
      }
    }
  )

  onSettled(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        props.onClose()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        props.onChangeIndex(Math.max(0, props.index - 1))
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        props.onChangeIndex(Math.min(props.images.length - 1, props.index + 1))
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const onPointerDown = (event: PointerEvent): void => {
    if (!zoomed() || event.button !== 0 || !scrollEl) return
    const rect = scrollEl.getBoundingClientRect()
    if (
      event.clientX >= rect.left + scrollEl.clientWidth ||
      event.clientY >= rect.top + scrollEl.clientHeight
    ) {
      return
    }
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: scrollEl.scrollLeft,
      top: scrollEl.scrollTop,
      captured: false
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId || !scrollEl) return
    if (!(event.buttons & 1)) {
      stopDrag()
      return
    }
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.captured) {
      if (Math.hypot(dx, dy) < 4) return
      scrollEl.setPointerCapture(event.pointerId)
      drag.captured = true
      setDragging(true)
    }
    scrollEl.scrollLeft = drag.left - dx
    scrollEl.scrollTop = drag.top - dy
  }

  const stopDrag = (event?: PointerEvent): void => {
    if (event && drag && event.pointerId !== drag.pointerId) return
    if (drag?.captured && scrollEl?.hasPointerCapture(drag.pointerId)) {
      scrollEl.releasePointerCapture(drag.pointerId)
    }
    drag = null
    setDragging(false)
  }

  const onWheel = (event: WheelEvent): void => {
    if (!zoomed() || !scrollEl) return
    const overflowsX = scrollEl.scrollWidth > scrollEl.clientWidth
    const overflowsY = scrollEl.scrollHeight > scrollEl.clientHeight
    if (overflowsX && !overflowsY && event.deltaX === 0 && event.deltaY !== 0) {
      event.preventDefault()
      scrollEl.scrollLeft += event.deltaY
    }
  }

  const current = () => props.images[props.index]

  return (
    <div
      class="fixed inset-0 z-lightbox grid place-items-center bg-overlay backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={current()?.label ?? 'Image preview'}
      onClick={() => props.onClose()}
    >
      <div
        class="flex flex-col w-[min(96vw,1200px)] max-h-[96vh] bg-surface border border-border rounded-md overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div class="flex items-center justify-between gap-3 py-2 px-3 border-b border-border">
          <span class="text-sm text-fg-secondary truncate font-mono">{current()?.label}</span>
          <div class="flex items-center gap-1 shrink-0">
            <IconButton
              icon="search"
              label={zoomed() ? 'Fit to view' : 'Zoom in'}
              size="sm"
              active={zoomed()}
              aria-pressed={ariaBool(zoomed())}
              onClick={() => setZoomed((v) => !v)}
            />
            <IconButton icon="x" label="Close" size="sm" onClick={() => props.onClose()} />
          </div>
        </div>
        <div class="relative flex-1 min-h-[200px] flex flex-col overflow-hidden bg-raised">
          <Show when={props.index > 0}>
            <IconButton
              variant="surface"
              class="absolute top-1/2 -translate-y-1/2 z-[1] left-2"
              icon="chevron-left"
              label="Previous"
              onClick={() => props.onChangeIndex(props.index - 1)}
            />
          </Show>
          <div
            ref={(el) => (scrollEl = el)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stopDrag}
            onPointerCancel={stopDrag}
            onLostPointerCapture={() => stopDrag()}
            onWheel={onWheel}
            class={[
              'flex-1 min-h-0 overflow-auto select-none',
              zoomed() && (dragging() ? 'cursor-grabbing' : 'cursor-grab')
            ]}
          >
            <div
              class={
                zoomed()
                  ? 'inline-block p-4'
                  : 'flex items-center justify-center p-4 min-h-full w-full'
              }
            >
              <img
                draggable="false"
                onDragStart={(event) => event.preventDefault()}
                class={[
                  'rounded-sm',
                  zoomed()
                    ? 'max-w-none max-h-none w-auto h-auto object-none'
                    : 'max-w-full max-h-[70vh] object-contain cursor-zoom-in'
                ]}
                onClick={() => {
                  if (!zoomed()) setZoomed(true)
                }}
                onDblClick={() => {
                  if (zoomed()) setZoomed(false)
                }}
                src={spectralUrl(current()?.src ?? '')}
                alt={current()?.label ?? 'Spectral'}
              />
            </div>
          </div>
          <Show when={props.index < props.images.length - 1}>
            <IconButton
              variant="surface"
              class="absolute top-1/2 -translate-y-1/2 z-[1] right-2"
              icon="chevron-right"
              label="Next"
              onClick={() => props.onChangeIndex(props.index + 1)}
            />
          </Show>
        </div>
        <div class="flex justify-end py-2 px-3 border-t border-border">
          <Button variant="ghost" size="sm" onClick={() => props.onClose()}>
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}
