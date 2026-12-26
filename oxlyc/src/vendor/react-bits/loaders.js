// Async chunks load only the selected background.
export const loaders = {
  aurora: () => import('./Aurora.jsx'),
  hyperspeed: () => import('./Hyperspeed.jsx'),
  silk: () => import('./Silk.jsx'),
  particles: () => import('./Particles.jsx'),
  liquidEther: () => import('./LiquidEther.jsx'),
  dotGrid: () => import('./DotGrid.jsx'),
  iridescence: () => import('./Iridescence.jsx'),
  threads: () => import('./Threads.jsx'),
  lightRays: () => import('./LightRays.jsx'),
  galaxy: () => import('./Galaxy.jsx'),
}
