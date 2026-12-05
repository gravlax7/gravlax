import type { GravlaxAPI } from '@shared/api'

declare global {
  interface Window {
    gravlax: GravlaxAPI
  }
}

export {}
