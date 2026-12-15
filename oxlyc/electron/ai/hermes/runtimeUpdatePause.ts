import { execHermesPython } from './portableRuntimeProcess';

const execute = execHermesPython

// A busy profile's listing RPC can stall even on a fresh connection. Use the
// running owner's control socket and its served profile's read-only ledger.
const ACTIVE_WORK = String.raw`
import pathlib, sys, psutil
from gateway.control_socket import identify_gateway, query_gateway_control
from persistence_assembly import open_persistence_reader
root, profile, expected = pathlib.Path(sys.argv[1]).resolve(), sys.argv[2], int(sys.argv[3])
home = root if profile == 'default' else (root / 'profiles' / profile).resolve()
identity = identify_gateway(root, timeout=5)
pid = identity['pid']
if expected != pid and expected not in [p.pid for p in psutil.Process(pid).parents()]:
    raise ValueError('Gateway process changed')
if not any(pathlib.Path(p['home']).resolve() == home for p in identity['served_profiles']):
    raise ValueError('Gateway does not serve the requested profile')
work = query_gateway_control(root, 'active-work', timeout=8)
if (work['pid'] != pid or type(work['active_agents']) is not int or work['active_agents'] < 0
        or not isinstance(work['active_work'], list)):
    raise ValueError('Invalid live gateway activity response')
busy = bool(work['active_agents'] or work['active_work'])
if not busy:
    with open_persistence_reader(home, patience_s=2) as store:
        busy = store.admissions.has_pending(statuses=frozenset({'queued', 'started', 'unknown'})) or store.worker_executions.has_live_worker()
if type(busy) is not bool:
    raise ValueError('Invalid profile activity response')
print('busy' if busy else 'idle')
`

export async function hasHermesUpdateWork(python: string, root: string, profile: string, pid: number, env: NodeJS.ProcessEnv): Promise<boolean> {
  const { stdout } = await execute(python, ['-B', '-c', ACTIVE_WORK, root, profile, String(pid)], {
    env, windowsHide: true, timeout: 30_000, maxBuffer: 128 * 1024,
  })
  const state = stdout.trim()
  if (state !== 'busy' && state !== 'idle') throw new Error('Invalid Hermes activity response')
  return state === 'busy'
}

// Use Hermes' own control protocol and drain policy. Check process ancestry
// because Windows venv python.exe launches a second interpreter process.
// An idle multi-profile gateway can spend over a minute releasing resources
// after draining its last turn. Only process exit releases the runtime for update.
const GATEWAY_EXIT_TIMEOUT_SECONDS = 180
const PAUSE = String.raw`
import pathlib, sys, time, psutil
from gateway.control_socket import identify_gateway, pause_gateway_for_update
home, owned = pathlib.Path(sys.argv[1]), int(sys.argv[2])
deadline = time.monotonic() + float(sys.argv[3]) / 1000
exit_timeout = int(sys.argv[4])
identity = identify_gateway(home, timeout=5)
if not identity:
    if psutil.pid_exists(owned):
        raise RuntimeError('Hermes update pause could not identify the owned gateway')
    sys.exit(0)
pid = int(identity.get('pid') or 0)
process = psutil.Process(pid)
if owned not in [pid, *[parent.pid for parent in process.parents()]]:
    raise RuntimeError('Hermes update pause refused a gateway owned by another process')
# A multiplexed gateway may serve HTTP while its secondary profiles are still
# starting. An early pause can leave that startup running throughout shutdown.
while identity.get('state') == 'starting':
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise RuntimeError('Hermes gateway is still starting; update deferred before pausing')
    time.sleep(min(0.5, remaining))
    identity = identify_gateway(home, timeout=5)
    if not identity or identity.get('pid') != pid or not process.is_running():
        raise RuntimeError('Hermes gateway owner changed during startup; update deferred')
# Older control-only gateways had neither state nor a session runtime protocol.
if ('state' in identity or 'runtime_protocol' in identity) and identity.get('state') != 'ready':
    raise RuntimeError('Hermes gateway is not ready for an update pause')
ack = pause_gateway_for_update(home, timeout=8)
if not ack or ack.get('pid') != pid or not (ack.get('pausing') or ack.get('already_stopping')):
    raise RuntimeError('Hermes update pause was not acknowledged; update deferred')
try:
    process.wait(timeout=exit_timeout)
except psutil.TimeoutExpired:
    raise RuntimeError('Hermes gateway has not exited after pausing; update deferred')
`

export async function pauseOwnedHermesForUpdate(python: string, home: string, pid: number, env: NodeJS.ProcessEnv,
  startupTimeoutMs: number, signal?: AbortSignal): Promise<void> {
  await execute(python, ['-B', '-c', PAUSE, home, String(pid), String(startupTimeoutMs), String(GATEWAY_EXIT_TIMEOUT_SECONDS)], {
    env, signal, windowsHide: true, timeout: startupTimeoutMs + (GATEWAY_EXIT_TIMEOUT_SECONDS + 30) * 1000, maxBuffer: 1024 * 1024,
  })
}
