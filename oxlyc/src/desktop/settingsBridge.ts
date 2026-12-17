import type { CollaborationSettings, CollaborationSettingsPatch } from '../../electron/settings/collaborationSettings'

export type DesktopProjectLocation = {
  path: string
  source: 'environment' | 'custom' | 'default'
}

export type DesktopProjectLocationError =
  | 'not-directory'
  | 'not-writable'
  | 'open-failed'
  | 'managed-by-environment'

export type DesktopProjectLocationResult =
  | { ok: true; location: DesktopProjectLocation; canceled?: boolean }
  | { ok: false; error: DesktopProjectLocationError }

export type DesktopSettingsBridge = {
  interfaceScale?: import('../../electron/shared/interfaceScale').InterfaceScaleBridge
  graphics?: {
    get: () => Promise<{ hardwareAccelerationEnabled: boolean; activeHardwareAccelerationEnabled: boolean; restartRequired: boolean }>
    set: (payload: { hardwareAccelerationEnabled: boolean }) => Promise<{ hardwareAccelerationEnabled: boolean; activeHardwareAccelerationEnabled: boolean; restartRequired: boolean }>
  }
  projectLocation: {
    get: () => Promise<DesktopProjectLocationResult>
    pick: () => Promise<DesktopProjectLocationResult>
    reset: () => Promise<DesktopProjectLocationResult>
    reveal: () => Promise<DesktopProjectLocationResult>
  }
  notifications: {
    get: () => Promise<import('../../electron/settings/notificationSettingsContract').NotificationSettings>
    set: (payload: unknown) => Promise<import('../../electron/settings/notificationSettingsContract').NotificationSettings>
  }
  collaboration: {
    get: () => Promise<CollaborationSettings>
    set: (payload: CollaborationSettingsPatch) => Promise<CollaborationSettings>
  }
  crewAcceptance: {
    get: () => Promise<import('../../electron/kanban/crewAcceptance').CrewAcceptanceState>
    set: (payload: unknown) => Promise<import('../../electron/kanban/crewAcceptance').CrewAcceptanceState>
  }
}
