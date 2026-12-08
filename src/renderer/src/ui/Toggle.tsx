import { ariaBool } from './aria'

export function Toggle(props: {
  on: boolean
  onChange: (on: boolean) => void
  label?: string
  disabled?: boolean
  class?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      class={[
        'relative inline-block w-11 h-4 p-0 shrink-0 rounded-full border-0 app-no-drag transition-colors duration-160 ease-snappy focus-visible:outline-none focus-visible:ring-focus disabled:opacity-45 disabled:cursor-not-allowed',
        props.on
          ? 'bg-accent enabled:hover:bg-accent-hover'
          : 'bg-toggle-track ring-1 ring-inset ring-border-strong enabled:hover:bg-toggle-track-hover',
        props.class
      ]}
      aria-checked={ariaBool(props.on)}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => {
        if (props.disabled) return
        props.onChange(!props.on)
      }}
    >
      <span
        class={[
          'pointer-events-none absolute top-0.5 size-3 rounded-full bg-toggle-thumb shadow-sm ring-1 ring-border/40 transition-[left] duration-160 ease-snappy',
          props.on ? 'left-7.5' : 'left-0.5'
        ]}
      />
    </button>
  )
}
