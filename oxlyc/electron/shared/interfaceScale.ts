/** A fixed percentage is the requested display scale, not a multiplier on top of Windows DPI. */
export type InterfaceScale = 'system' | number

export type InterfaceScaleState = {
  value: InterfaceScale
  systemPercent: number
  appliedPercent: number
  choices: number[]
  showWelcome: boolean
}

export type InterfaceScaleBridge = {
  get(): Promise<InterfaceScaleState>
  preview(value: InterfaceScale): Promise<InterfaceScaleState>
  set(value: InterfaceScale): Promise<InterfaceScaleState>
  onChange(callback: (state: InterfaceScaleState) => void): () => void
}
