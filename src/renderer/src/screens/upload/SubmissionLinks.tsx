import { Show } from 'solid-js'
import type { UploadSubmission } from '@shared/types'
import { lossyReportPhrase } from '@shared/upload/lossyReport'
import { Button } from '../../ui'

/** Torrent link and lossy-report note for one tracker submission. */
export function SubmissionLinks(props: { submission: UploadSubmission; sourceMedia?: string }) {
  return (
    <>
      <Show when={props.submission.url}>
        {(url) => (
          <Button
            variant="link"
            onClick={() => void window.gravlax.shell.openExternal(url())}
          >
            Open torrent
          </Button>
        )}
      </Show>
      <Show when={props.submission.lossyReport === 'failed'}>
        <span class="text-sm text-fg-muted">
          Torrent uploaded, but the {lossyReportPhrase(props.sourceMedia)} report failed — file it by hand.
        </span>
      </Show>
    </>
  )
}
