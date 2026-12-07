import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'

export function Card(
  props: {
    selected?: boolean
    interactive?: boolean
    children?: JSX.Element
  } & JSX.HTMLAttributes<HTMLDivElement>
) {
  const rest = omit(props, 'selected', 'interactive', 'children', 'class')
  return (
    <div
      {...rest}
      class={[
        'border rounded-md p-4 transition-colors duration-120 ease-snappy',
        props.selected
          ? 'border-accent bg-accent-dim shadow-[inset_0_0_0_1px_var(--accent-border)]'
          : props.interactive
            ? 'bg-raised border-border cursor-pointer hover:border-border-strong'
            : 'bg-raised border-border',
        props.interactive && props.selected && 'cursor-pointer',
        props.class
      ]}
    >
      {props.children}
    </div>
  )
}

export function Section(props: {
  title?: string
  description?: string
  children?: JSX.Element
  class?: string
}) {
  return (
    <section class={['flex flex-col gap-3', props.class]}>
      {props.title ? <h2 class="text-lg font-semibold m-0">{props.title}</h2> : null}
      {props.description ? (
        <p class="m-0 text-fg-secondary text-md">{props.description}</p>
      ) : null}
      {props.children}
    </section>
  )
}

export function ContentFrame(
  props: { wide?: boolean; children?: JSX.Element } & JSX.HTMLAttributes<HTMLDivElement>
) {
  const rest = omit(props, 'wide', 'children', 'class')
  return (
    <div
      {...rest}
      class={[
        '@container w-full mx-auto',
        props.wide ? 'max-w-none' : 'max-w-(--content-max)',
        props.class
      ]}
    >
      {props.children}
    </div>
  )
}
