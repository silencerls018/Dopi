import type { NativeCanvasAgent } from '../../shared/nativeCanvas';
import type { runNativeCanvasTurn } from './runtime';

/** One registry for canvas and music; adapters, login and lifecycle stay shared. */
export const nativeRuntimes: Record<NativeCanvasAgent, typeof runNativeCanvasTurn> = {
  codex: input => import('./runtime').then(runtime => runtime.runNativeCanvasTurn(input)),
  workbuddy: input => import('./workbuddyRuntime').then(runtime => runtime.runWorkBuddyCanvasTurn(input)),
  qoder: input => import('./qoderRuntime').then(runtime => runtime.runQoderCanvasTurn(input)),
  gemini: input => import('./geminiRuntime').then(runtime => runtime.runGeminiCanvasTurn(input)),
  doubao: input => import('./doubaoRuntime').then(runtime => runtime.runDoubaoCanvasTurn(input)),
  doubaocli: input => import('./doubaoCliRuntime').then(runtime => runtime.runDoubaoCliCanvasTurn(input)),
  trae: input => import('./traeRuntime').then(runtime => runtime.runTraeCanvasTurn(input)),
  minimax: input => import('./minimaxRuntime').then(runtime => runtime.runMiniMaxCanvasTurn(input)),
  traedesktop: input => import('./traeDesktopRuntime').then(runtime => runtime.runTraeDesktopCanvasTurn(input)),
  zcode: input => import('./zcodeRuntime').then(runtime => runtime.runZCodeCanvasTurn(input)),
};
