export function ProgressBar(props: {
  value: number
  max?: number
  tone?: 'default' | 'accent' | 'success'
  class?: string
  label?: string
}) {
  const max = () => Math.max(props.max ?? 100, 0)
  const pct = () => {
    if (max() <= 0) return 0
    return Math.min(100, Math.max(0, (props.value / max()) * 100))
  }
  const barToneClass = () => {
    if (props.tone === 'accent') return 'bg-accent'
    if (props.tone === 'success') return 'bg-success'
    return 'bg-progress'
  }
  return (
    <div
      class={['h-1.5 bg-hover rounded-full overflow-hidden', props.class]}
      role="progressbar"
      aria-valuenow={props.value}
      aria-valuemin={0}
      aria-valuemax={max()}
      aria-label={props.label}
    >
      <div
        class={['h-full rounded-full transition-[width] duration-160 ease-snappy', barToneClass()]}
        style={{ width: `${pct()}%` }}
      />
    </div>
  )
}
