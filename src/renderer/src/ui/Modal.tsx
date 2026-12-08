import { For, Show, createSignal, onSettled, untrack } from 'solid-js'

export function Modal(props: {
  title: string
  description?: string
  options: string[]
  defaultIndex?: number
  destructiveIndex?: number
  onChoose: (index: number) => void
}) {
  const [index, setIndex] = createSignal(untrack(() => props.defaultIndex ?? 0))

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      setIndex((i) => (i + 1) % props.options.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      setIndex((i) => (i - 1 + props.options.length) % props.options.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      props.onChoose(index())
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      props.onChoose(props.options.length - 1)
    }
  }

  onSettled(() => {
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div
      class="fixed inset-0 z-modal grid place-items-center bg-overlay backdrop-blur-xs app-no-drag"
      role="presentation"
    >
      <div
        class="w-[min(440px,calc(100vw-32px))] bg-raised border border-border-focus rounded-lg p-5 shadow-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <h2 id="modal-title" class="m-0 mb-2 text-lg font-bold">
          {props.title}
        </h2>
        <Show when={props.description}>
          {(desc) => (
            /* The upload confirmation lists one torrent per line. */
            <p class="m-0 mb-4 text-fg-secondary text-md leading-[1.45] whitespace-pre-line">
              {desc()}
            </p>
          )}
        </Show>
        <div class="flex flex-col gap-1">
          <For each={props.options}>
            {(option, i) => {
              const isActive = () => i() === index()
              const isDestructive = () => props.destructiveIndex === i()
              return (
                <button
                  type="button"
                  data-active={isActive() ? 'true' : 'false'}
                  class={[
                    'text-left px-2.5 py-2 border border-transparent rounded-sm transition-colors duration-120 ease-snappy',
                    isActive() && isDestructive()
                      ? 'bg-error text-error-fg enabled:hover:bg-error/85'
                      : isActive()
                        ? 'bg-accent text-accent-fg enabled:hover:bg-accent-hover'
                        : 'bg-transparent text-fg enabled:hover:bg-hover'
                  ]}
                  onClick={() => props.onChoose(i())}
                  onMouseEnter={() => setIndex(i())}
                >
                  {option}
                </button>
              )
            }}
          </For>
        </div>
      </div>
    </div>
  )
}
