// Stable request contracts retained for replacement 3D integrations.
export type Scene3DPropKind =
  | 'car' | 'building' | 'tree' | 'streetlamp' | 'wall'
  | 'suv' | 'bus' | 'bicycle' | 'scooter' | 'sofa' | 'diningTable'
  | 'fridge' | 'washingMachine' | 'trashBins' | 'atm' | 'backpack'

export type StagingLayout = 'solo' | 'facing' | 'side-by-side' | 'line' | 'behind' | 'circle'
export type StagingFacing = 'toward' | 'away' | 'camera' | 'left' | 'right'
export type StagingCameraAngle = 'front' | 'three-quarter' | 'side' | 'back'
export type StagingCameraHeight = 'eye' | 'low' | 'high' | 'overhead'
export type StagingShot = 'wide' | 'medium' | 'close'
export type StagingEnvironment = 'studio' | 'day' | 'night'

export type CameraMove =
  | 'orbit_left'
  | 'orbit_right'
  | 'push_in'
  | 'pull_out'
  | 'crane_up'
  | 'crane_down'
  | 'track_left'
  | 'track_right'
  | 'arc_left'
  | 'arc_right'
  | 'zoom_in'
  | 'zoom_out'
  | 'dolly_zoom'

export type CameraSpeed = 'slow' | 'medium' | 'fast'
export const CAMERA_SPEED_DURATION: Record<CameraSpeed, number> = { slow: 8, medium: 5, fast: 3 }

// 运镜中文标签（轨迹命名 / UI 用）。
export const CAMERA_MOVE_LABEL: Record<CameraMove, string> = {
  orbit_left: '左环绕',
  orbit_right: '右环绕',
  push_in: '推近',
  pull_out: '拉远',
  crane_up: '升镜',
  crane_down: '降镜',
  track_left: '左横移跟拍',
  track_right: '右横移跟拍',
  arc_left: '左弧线',
  arc_right: '右弧线',
  zoom_in: '变焦推',
  zoom_out: '变焦拉',
  dolly_zoom: '希区柯克变焦',
}

export type Scene3DSceneTemplate = 'street' | 'room'

export type ScenePropPlacement = {
  kind: Scene3DPropKind
  position?: [number, number] // [x, z]，地面坐标
  rotationY?: number // 度
  scale?: number
}

export type StagingCharacterSpec = {
  name?: string
  pose?: string
  facing?: StagingFacing
}

export type StagingSpec = {
  characters: StagingCharacterSpec[]
  layout?: StagingLayout
  camera?: { angle?: StagingCameraAngle; height?: StagingCameraHeight; shot?: StagingShot }
  environment?: StagingEnvironment
  crowd?: { rows: number; columns: number } | null
  sceneTemplate?: Scene3DSceneTemplate
  props?: ScenePropPlacement[]
}

export type CameraMoveSpec = {
  move: CameraMove
  speed?: CameraSpeed
  shot?: StagingShot
  subjectPose?: string
  sceneTemplate?: Scene3DSceneTemplate
  props?: ScenePropPlacement[]
}
