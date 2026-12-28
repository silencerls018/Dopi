// The moving target is the background's point of influence only. The cursor and
// canvas gestures always use the original coordinates.
const RESPONSE = 22 // rad/s, about 180 ms to cover 90% of a step
const REST_DISTANCE = 0.25 // CSS pixels

type Axis = { position: number; velocity: number; target: number }

function axis(value: number): Axis {
  return { position: value, velocity: 0, target: value }
}

// Exact critically damped response over dt, retaining velocity across retargets.
// Stop at the target if a sudden reversal would carry us past it.
function advance(a: Axis, dt: number, decay: number) {
  const error = a.position - a.target
  const slope = a.velocity + RESPONSE * error
  const next = (error + slope * dt) * decay
  if (error * next <= 0 || Math.abs(next) < REST_DISTANCE) {
    a.position = a.target
    a.velocity = 0
  } else {
    a.position = a.target + next
    a.velocity = (a.velocity - RESPONSE * slope * dt) * decay
  }
}

export function createPointerMotion(emit: (x: number, y: number) => void) {
  let point: { x: Axis; y: Axis; last: number } | undefined
  const moving = () => !!point && (point.x.position !== point.x.target || point.y.position !== point.y.target)
  return {
    moving,
    clear() { point = undefined },
    target(x: number, y: number, now: number) {
      if (!point) {
        // Start locally. Drawing from the center would create a phantom stroke
        // in the fluid simulation or a line of displaced dots on entry.
        point = { x: axis(x), y: axis(y), last: now }
        emit(x, y)
        return
      }
      if (!moving()) point.last = now
      point.x.target = x
      point.y.target = y
    },
    step(now: number) {
      if (!point || !moving() || now <= point.last) return
      const dt = Math.min(0.05, (now - point.last) / 1000)
      point.last = now
      const decay = Math.exp(-RESPONSE * dt)
      advance(point.x, dt, decay)
      advance(point.y, dt, decay)
      emit(point.x.position, point.y.position)
    },
  }
}
