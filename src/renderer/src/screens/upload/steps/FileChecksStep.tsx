import { For, Show, createSignal } from 'solid-js'
import type {
  RepairFlowProgress,
  RepairFlowStage,
  SourceMedia,
  UploadFlowStateJSON
} from '@shared/types'
import { SOURCE_MEDIA_OPTIONS } from '@shared/upload/sourceMedia'
import { Card, Icon, ProgressBar, Section, SegmentedControl, Spinner, ariaBool } from '../../../ui'
import {
  AudioLimitsResult,
  AudioSettingsResult,
  FileChecksResult,
  IntegrityResult,
  LogcheckerResult,
  MqaResult,
  StructureResult,
  UpconvertResult
} from '../fileChecks'

const REPAIR_STAGES: Array<{ id: RepairFlowStage; label: string }> = [
  { id: 'scan', label: 'Confirm failures' },
  { id: 'repair', label: 'Repair FLACs' },
  { id: 'verify', label: 'Verify integrity' },
  { id: 'mqa', label: 'Check MQA' },
  { id: 'upconvert', label: 'Check upconverts' }
]

function repairStageIndex(stage: RepairFlowStage): number {
  return REPAIR_STAGES.findIndex((item) => item.id === stage)
}

function repairProgressLabel(label: string): string {
  const separator = label.indexOf(' — ')
  return separator < 0 ? label : label.slice(separator + 3)
}

function RepairProgress(props: { progress: RepairFlowProgress; sourceMedia: SourceMedia }) {
  const currentStage = () => repairStageIndex(props.progress.stage)
  return (
    <FileChecksResult tone="info" icon="activity">
      <div class="font-semibold">Checking FLACs and repairing issues…</div>
      <div class="grid gap-[5px] my-0.5" aria-label="Repair stages">
        <For each={REPAIR_STAGES}>
          {(stage, index) => {
            const status = () =>
              index() < currentStage()
                ? 'done'
                : index() === currentStage()
                  ? 'current'
                  : 'upcoming'
            return (
              <div
                class={[
                  'flex items-center gap-2 text-sm',
                  status() === 'done'
                    ? 'text-success'
                    : status() === 'current'
                      ? 'text-fg font-semibold'
                      : 'text-fg-muted'
                ]}
              >
                <span
                  class={[
                    'inline-flex items-center justify-center size-5 flex-[0_0_20px] border rounded-full text-xs',
                    status() === 'done'
                      ? 'border-success'
                      : status() === 'current'
                        ? 'border-progress text-progress'
                        : 'border-border-strong'
                  ]}
                >
                  <Show
                    when={status() === 'done'}
                    fallback={
                      <Show when={status() === 'current'} fallback={index() + 1}>
                        <Spinner size="sm" />
                      </Show>
                    }
                  >
                    <Icon name="check" size={14} />
                  </Show>
                </span>
                <span>{stage.label}</span>
              </div>
            )
          }}
        </For>
      </div>
      <div class="text-sm text-fg-secondary">
        Stage {currentStage() + 1} of {REPAIR_STAGES.length}
        {props.progress.label ? ` — ${repairProgressLabel(props.progress.label)}` : ''}
      </div>
      <Show when={props.sourceMedia === 'CD'}>
        <div class="text-sm text-fg-secondary">Rip logs are checked at the same time.</div>
      </Show>
      <Show when={props.progress.total > 0}>
        <ProgressBar
          value={props.progress.current}
          max={props.progress.total}
          label={`${REPAIR_STAGES[currentStage()]?.label ?? 'Repair'} progress`}
        />
      </Show>
    </FileChecksResult>
  )
}

export function FileChecksStep(props: { state: UploadFlowStateJSON }) {
  const [expanded, setExpanded] = createSignal(false)

  const task = () => props.state.background.tasks.find((t) => t.id === 'file-checks')
  const detail = () => task()?.detail ?? ''
  const status = () => task()?.status
  const fileChecks = () => props.state.fileChecks
  const media = () => props.state.draft.sourceMedia
  const logCount = () => props.state.fileChecks.logs.logFiles.length
  return (
    <Section>
      <Show when={media()}>
        <Card class="flex items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-medium text-fg-secondary mb-1">Source media</div>
            <div class="text-sm text-fg-secondary">
              {media() === 'CD'
                ? logCount() > 0
                  ? `Read as a CD rip from ${logCount()} log file${logCount() === 1 ? '' : 's'}. Rip logs go to the tracker's logchecker.`
                  : "Read as a CD rip. Rip logs go to the tracker's logchecker."
                : 'No rip logs found, so this is read as WEB. Switch to CD to run the logchecker.'}
            </div>
          </div>
          <SegmentedControl
            value={media() || 'WEB'}
            options={SOURCE_MEDIA_OPTIONS.map((option: SourceMedia) => ({ value: option, label: option }))}
            onChange={(next) => void window.gravlax.upload.selectSourceMedia(next)}
          />
        </Card>
      </Show>

      <Show when={!task()}>
        <FileChecksResult tone="info" icon={props.state.draft.sourcePath ? 'activity' : 'info'}>
          <Show
            when={props.state.draft.sourcePath}
            fallback={
              <>
                <div class="font-semibold">Waiting for a source folder</div>
                <div class="text-sm text-fg-secondary">
                  Choose a release from the start menu to begin file checks.
                </div>
              </>
            }
          >
            <div class="font-semibold">Preparing the working copy…</div>
            <div class="text-sm text-fg-secondary">
              Copying the release, then reading it to work out WEB or CD.
            </div>
          </Show>
        </FileChecksResult>
      </Show>

      <Show when={
        task() &&
        (status() === 'running' || status() === 'queued') &&
        fileChecks().repair
      }>
        <RepairProgress progress={fileChecks().repair!} sourceMedia={media() || 'WEB'} />
      </Show>

      <Show when={
        task() &&
        (status() === 'running' || status() === 'queued') &&
        !fileChecks().repair
      }>
        <FileChecksResult tone="info" icon="activity">
          <div class="font-semibold">Checking files…</div>
          <div class="text-sm text-fg-secondary">
            {task()?.progressTotal && task()!.progressTotal > 0
              ? `${task()!.progressCurrent}/${task()!.progressTotal}${task()!.progressLabel ? ` — ${task()!.progressLabel}` : ''}`
              : 'Scanning release files for issues…'}
          </div>
          <Show when={(task()?.progressTotal ?? 0) > 0}>
            <ProgressBar
              value={task()!.progressCurrent ?? 0}
              max={task()!.progressTotal ?? 0}
              label="File checks progress"
            />
          </Show>
        </FileChecksResult>
      </Show>

      <Show when={status() === 'failed'}>
        <FileChecksResult tone="error" icon="alert-triangle">
          <div class="font-semibold">File checks failed</div>
          <Show when={fileChecks().error}>
            {(message) => <div class="text-sm text-fg-secondary">{message()}</div>}
          </Show>
        </FileChecksResult>
      </Show>

      <Show when={status() === 'succeeded'}>
        <StructureResult state={props.state} />
        <AudioLimitsResult fileChecks={fileChecks()} />
        <AudioSettingsResult audio={fileChecks().audio} />
        <IntegrityResult state={props.state} />
        <MqaResult fileChecks={fileChecks()} />
        <UpconvertResult fileChecks={fileChecks()} />
        <LogcheckerResult fileChecks={fileChecks()} />
      </Show>

      <Show when={detail()}>
        <Card class="flex flex-col gap-3">
          <button
            type="button"
            class="inline-flex items-center self-start gap-1 p-0 border-0 bg-transparent text-fg-secondary text-sm font-medium transition-colors duration-120 ease-snappy hover:text-fg"
            aria-expanded={ariaBool(expanded())}
            onClick={() => setExpanded((v) => !v)}
          >
            <Icon
              name="chevron-down"
              size={14}
              class={['transition-transform duration-120 ease-snappy', expanded() && 'rotate-180']}
            />
            {expanded() ? 'Hide log' : 'Show log'}
          </button>
          <Show when={expanded()}>
            <pre class="m-0 p-3 bg-surface border border-border rounded-sm text-sm whitespace-pre-wrap overflow-auto max-h-60 font-mono">
              {detail()}
            </pre>
          </Show>
        </Card>
      </Show>
    </Section>
  )
}
