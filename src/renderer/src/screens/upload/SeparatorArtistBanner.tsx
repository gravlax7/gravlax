import { For, Show, snapshot } from 'solid-js'
import type { Release } from '@shared/types'
import {
  applySeparatorArtistAction,
  pendingSeparatorArtists,
  separatorArtistOptions,
  type SeparatorArtistAction
} from '@shared/tags/editor'
import { Button, Card, Icon, type IconName } from '../../ui'

export function SeparatorArtistBanner(props: {
  release: Release | undefined
  onResolve: (release: Release) => void
}) {
  const pending = () => pendingSeparatorArtists(props.release)

  const resolve = (name: string, action: SeparatorArtistAction): void => {
    props.onResolve(applySeparatorArtistAction(snapshot(props.release ?? {}), name, action))
  }

  return (
    <Show when={pending().length > 0}>
      <Card class="flex flex-col gap-4">
        <div class="flex items-start gap-3">
          <Icon name="info" class="mt-px text-info" />
          <div>
            <div class="font-semibold">Ambiguous artist names</div>
            <div class="mt-0.5 text-fg-secondary text-sm">
              We don't know what's in these names. Pick how to read each one.
            </div>
          </div>
        </div>
        <div class="grid grid-cols-[fit-content(45%)_1fr] items-center gap-y-2 gap-x-4">
          <For each={pending()}>
            {(name) => (
              <div class="contents">
                <span class="font-mono justify-self-start min-w-0 text-fg text-sm font-medium wrap-anywhere">
                  {name}
                </span>
                <div class="flex flex-wrap gap-2">
                  <For each={separatorArtistOptions(name)}>
                    {(option) => (
                      <Button
                        size="sm"
                        wrap
                        variant={option.action === 'keep' ? 'ghost' : 'secondary'}
                        onClick={() => resolve(name, option.action)}
                      >
                        <Icon name={separatorActionIcon(option.action)} size={14} />
                        {option.label}
                      </Button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </div>
      </Card>
    </Show>
  )
}

function separatorActionIcon(action: SeparatorArtistAction): IconName {
  switch (action) {
    case 'split':
      return 'users'
    case 'reorder':
      return 'arrow-left-right'
    case 'keep':
      return 'user'
  }
}
