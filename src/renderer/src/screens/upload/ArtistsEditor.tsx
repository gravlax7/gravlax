import { For } from 'solid-js'
import type { Artist } from '@shared/types'
import {
  ARTIST_ROLE_PRESETS,
  DEFAULT_ARTIST_ROLE
} from '@shared/types/upload'
import {
  artistHasMainRole,
  artistRoleLabel,
  normalizeArtistRole
} from '@shared/tags/editor'
import { Button, Input, Select } from '../../ui'

const ROLE_OPTIONS = [...ARTIST_ROLE_PRESETS]

export type ArtistEditAction =
  | { type: 'name'; index: number; name: string }
  | { type: 'role'; index: number; role: string }
  | { type: 'remove'; index: number }
  | { type: 'add' }

export function ArtistsEditor(props: {
  artists: Artist[]
  onEdit: (action: ArtistEditAction) => void
  onCommit?: () => void
  onFieldBlur?: () => void
  autoFocus?: boolean
}) {
  const updateRole = (index: number, role: string): void => {
    const nextRole = normalizeArtistRole(role)
    const current = props.artists[index]
    if (
      current &&
      artistHasMainRole(current) &&
      nextRole !== DEFAULT_ARTIST_ROLE &&
      props.artists.filter(artistHasMainRole).length <= 1
    ) {
      return
    }
    props.onEdit({ type: 'role', index, role: nextRole })
  }

  const removeAt = (index: number): void => {
    const current = props.artists[index]
    if (!current) return
    if (artistHasMainRole(current) && props.artists.filter(artistHasMainRole).length <= 1) {
      return
    }
    props.onEdit({ type: 'remove', index })
  }

  const addArtist = (): void => {
    props.onEdit({ type: 'add' })
  }

  const canRemove = (index: number): boolean => {
    const current = props.artists[index]
    if (!current) return false
    if (!artistHasMainRole(current)) return true
    return props.artists.filter(artistHasMainRole).length > 1
  }

  return (
    <div
      class="flex flex-col gap-1.5"
      onFocusOut={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          props.onFieldBlur?.()
        }
      }}
    >
      <For each={props.artists} keyed={false}>
        {(artist, index) => (
          <div class="flex gap-1.5 items-center">
            <Input
              density="compact"
              mono
              class="flex-1"
              ref={(el) => {
                if ((props.autoFocus ?? true) && index === 0) {
                  queueMicrotask(() => {
                    el.focus()
                    el.select()
                  })
                }
              }}
              value={artist().name ?? ''}
              placeholder="Artist"
              onInput={(event) =>
                props.onEdit({
                  type: 'name',
                  index,
                  name: event.currentTarget.value
                })
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  props.onCommit?.()
                }
              }}
            />
            <Select
              value={normalizeArtistRole(artist().role ?? '')}
              options={ROLE_OPTIONS}
              labelFor={artistRoleLabel}
              minWidth={false}
              class="w-[150px] shrink-0"
              onChange={(role) => updateRole(index, role)}
            />
            <Button
              variant="secondary"
              size="sm"
              flush
              aria-label="Remove artist"
              disabled={!canRemove(index)}
              onClick={() => removeAt(index)}
              class="shrink-0 w-8 leading-none"
            >
              −
            </Button>
          </div>
        )}
      </For>
      <Button
        variant="secondary"
        size="sm"
        flush
        aria-label="Add artist"
        onClick={addArtist}
        class="self-start w-8 leading-none"
      >
        +
      </Button>
    </div>
  )
}
