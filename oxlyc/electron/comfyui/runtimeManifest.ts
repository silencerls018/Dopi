import { uiText } from '../i18n/uiText'
import type { RuntimeArtifact, RuntimePackage, RuntimeTarget } from './runtimeContract';

// Pinned from MiniMax Design 4.0.4's published backend-bundle.json, not a local runtime/config.
// Python is separately supplied by Astral's standalone distribution. No Hub interpreter is reused.
const cdn = 'https://cdn.hailuoai.com/public_assets/comfyui-backend/';
const cuda12 = {
  version: '0.1.11', bytes: 3305551891, installedBytes: 6699614572,
  url: cdn + 'win32-x64-nvidia-cuda12/releases/0.1.11/build-20260904043839/comfyui-backend-0.1.11-win32-x64-nvidia-cuda12.tar.gz',
  sha256: '443e2798f403ae2ecc1cbced9ad284ced282a3767d16d9ad7809f5b58f03cd5c',
};
const directml = {
  version: '0.1.7', bytes: 831195199, installedBytes: 1743603890,
  url: cdn + 'win32-x64-amd-directml/releases/0.1.7/build-20260811085542/comfyui-backend-0.1.7-win32-x64-amd-directml.tar.gz',
  sha256: '7b9545dbf32770e15f56b5da208c1d984fbc1b500ad5a27ed71ca8368177260e',
};
export const RUNTIME_PACKAGES: Record<RuntimeTarget, RuntimePackage> = {
  cuda12: { ...cuda12, id: 'cuda12', label: 'NVIDIA · CUDA 12.6' },
  cuda13: {
    id: 'cuda13', get label() { return uiText('nvidiaRtx50SeriesCuda13') }, version: '0.1.11', bytes: 2692010146, installedBytes: 5476274602,
    url: cdn + 'candidates/win32-x64-nvidia-cuda13/releases/0.1.11/build-20260904052750/comfyui-backend-0.1.11-win32-x64-nvidia-cuda13.tar.gz',
    sha256: '959df0710dfff24c20e91e9aefb7461861fc4ae25e103f8c746cbb2f56bcc638',
  },
  directml: { ...directml, id: 'directml', label: 'AMD / Intel · DirectML' },
  cpu: { ...directml, id: 'cpu', get label() { return uiText('cpuSlowerNoDedicatedGpuRequired') } },
};
export const RUNTIME_PYTHON: RuntimeArtifact = {
  url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261021/cpython-3.12.15%2B20261021-x86_64-pc-windows-msvc-install_only.tar.gz',
  bytes: 46388793, sha256: 'be7f14464d1d66f84429ad27e01f6d1482963afff64a2fb5256b2a51c7b5d398',
};
export function chooseRuntimeTarget(gpus: Array<{ name: string; compute: number; driver: number }>): RuntimeTarget {
  const nvidia = gpus.filter(gpu => gpu.compute > 0);
  if (nvidia.some(gpu => gpu.compute >= 12 && gpu.driver >= 580)) return 'cuda13';
  if (nvidia.some(gpu => gpu.compute >= 5 && gpu.compute < 12 && gpu.driver >= 560)) return 'cuda12';
  return gpus.some(gpu => /AMD|Radeon|Intel.*(?:Arc|Graphics)/i.test(gpu.name)) ? 'directml' : 'cpu';
}
