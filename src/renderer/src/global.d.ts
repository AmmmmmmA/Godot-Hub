import type { GodotHubApi } from '../../shared/api'

declare global {
  interface Window {
    api: GodotHubApi
  }
}

export {}
