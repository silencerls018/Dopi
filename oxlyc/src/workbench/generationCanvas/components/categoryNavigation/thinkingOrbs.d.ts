export type ThinkingOrbStyle = { id: string; name: string; period: number }
export type ThinkingOrbDot = { x: number; y: number; r: number; a: number; accent: boolean }
export const ORB_STYLES: ThinkingOrbStyle[]
export function sizeDotScale(size: number): number
export function orbDots(style: number, phase: number, size: number, dotScale: number): ThinkingOrbDot[]
