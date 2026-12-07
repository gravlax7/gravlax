export function Spinner(props: { size?: 'sm' | 'md' | 'lg'; class?: string }) {
  const size = () => props.size ?? 'md'
  const sizeClass = () => {
    if (size() === 'sm') return 'size-3 border-[1.5px]'
    if (size() === 'lg') return 'size-6 border-[2.5px]'
    return 'size-4 border-2'
  }
  return (
    <span
      class={[
        'inline-block shrink-0 rounded-full border-border-strong border-t-accent animate-spin',
        sizeClass(),
        props.class
      ]}
      role="status"
      aria-label="Loading"
    />
  )
}
