import type { JSX } from '@solidjs/web'
import type { CheckTone } from '@shared/upload/fileChecks'
import { Card, Icon, type IconName } from '../../../ui'

const TONE_ICON_CLASS: Record<CheckTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  info: 'text-info'
}

export function FileChecksResult(props: {
  tone: CheckTone
  icon: IconName
  children: JSX.Element
}) {
  return (
    <Card class="flex items-start gap-3">
      <Icon name={props.icon} size={20} class={['mt-px', TONE_ICON_CLASS[props.tone]]} />
      <div class="flex flex-col gap-2 min-w-0 flex-1">{props.children}</div>
    </Card>
  )
}
