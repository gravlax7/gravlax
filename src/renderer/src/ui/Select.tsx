import { For, Show, createEffect, createSignal } from 'solid-js'
import { Icon } from './Icon'
import { ariaBool } from './aria'
import type { ControlSurface } from './Input'

export function Select(props: {
  value: string
  options: string[]
  onChange: (value: string) => void
  labelFor?: (value: string) => string
  surface?: ControlSurface
  invalid?: boolean
  minWidth?: boolean
  class?: string
}) {
  const [open, setOpen] = createSignal(false)
  const [highlight, setHighlight] = createSignal(0)
  let root!: HTMLDivElement

  const label = (value: string): string => props.labelFor?.(value) ?? value

  const selectedIndex = (): number => {
    const idx = props.options.indexOf(props.value)
    return idx >= 0 ? idx : 0
  }

  const openMenu = (): void => {
    setHighlight(selectedIndex())
    setOpen(true)
  }

  const close = (): void => {
    setOpen(false)
  }

  const choose = (value: string): void => {
    props.onChange(value)
    close()
  }

  const onDocPointer = (event: PointerEvent): void => {
    if (!open()) return
    if (root.contains(event.target as Node)) return
    close()
  }

  const onKey = (event: KeyboardEvent): void => {
    if (!open()) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === ' '
      ) {
        event.preventDefault()
        openMenu()
      }
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlight((i) => (i + 1) % props.options.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((i) => (i - 1 + props.options.length) % props.options.length)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const option = props.options[highlight()]
      if (option != null) choose(option)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return
      document.addEventListener('pointerdown', onDocPointer, true)
      return () => document.removeEventListener('pointerdown', onDocPointer, true)
    }
  )

  return (
    <div
      ref={root}
      class={[
        'app-no-drag relative inline-block',
        props.minWidth !== false && 'min-w-[180px]',
        props.class
      ]}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={ariaBool(open())}
        onClick={() => (open() ? close() : openMenu())}
        onKeyDown={onKey}
        class={[
          'flex h-8 w-full items-center justify-between gap-3 rounded-sm border px-2.5 text-left text-fg transition-colors duration-120 ease-snappy',
          (props.surface ?? 'base') === 'surface' ? 'bg-surface' : 'bg-base',
          open()
            ? 'border-border-focus'
            : props.invalid
              ? 'border-error/65'
              : 'border-border'
        ]}
      >
        <span class="truncate">{label(props.value) || 'Select…'}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      <Show when={open()}>
        <div
          role="listbox"
          class="absolute top-[calc(100%+4px)] left-0 right-0 z-dropdown bg-raised border border-border rounded-md p-1 shadow-md max-h-60 overflow-auto"
        >
          <For each={props.options}>
            {(option, i) => {
              const active = (): boolean => i() === highlight()
              const selected = (): boolean => option === props.value
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={ariaBool(selected())}
                  onMouseEnter={() => setHighlight(i())}
                  onClick={() => choose(option)}
                  class={[
                    'flex w-full items-center gap-2 rounded-sm border border-transparent px-2.5 py-[7px] text-left',
                    active() ? 'bg-accent text-accent-fg' : 'bg-transparent text-fg'
                  ]}
                >
                  <span class="w-3.5 shrink-0 flex">
                    <Show when={selected()}>
                      <Icon name="check" size={14} />
                    </Show>
                  </span>
                  <span>{label(option)}</span>
                </button>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
