import type { JSX } from '@solidjs/web'
import type { UploadTrackerId } from '@shared/types'
import { trackerName } from '@shared/trackers'
import redactedIcon from '../assets/trackers/redacted.png'
import orpheusIcon from '../assets/trackers/orpheus.png'

const ICONS: Record<UploadTrackerId, string> = {
  redacted: redactedIcon,
  orpheus: orpheusIcon
}

export function trackerLabel(id: UploadTrackerId): string {
  return trackerName(id)
}

export function TrackerIcon(props: {
  trackerId: UploadTrackerId
  size?: number
  class?: string
  alt?: string
}): JSX.Element {
  const size = () => props.size ?? 16
  return (
    <img
      class={['inline-block shrink-0 rounded-[3px] object-cover align-middle', props.class]}
      src={ICONS[props.trackerId]}
      width={size()}
      height={size()}
      alt={props.alt ?? trackerName(props.trackerId)}
      draggable={false}
    />
  )
}
