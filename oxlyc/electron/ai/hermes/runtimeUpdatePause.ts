import { execHermesPython } from './portableRuntimeProcess';

const execute = execHermesPython

// Use Hermes' own control protocol and drain policy. Check process ancestry
// because Windows venv python.exe launches a second interpreter process.
const PAUSE = String.raw`
import pathlib, sys, psutil
from gateway.control_socket import identify_gateway, pause_gateway_for_update
home, owned = pathlib.Path(sys.argv[1]), int(sys.argv[2])
identity = identify_gateway(home, timeout=5)
if not identity:
    if psutil.pid_exists(owned):
        raise RuntimeError('Hermes update pause could not identify the owned gateway')
    sys.exit(0)
pid = int(identity.get('pid') or 0)
process = psutil.Process(pid)
if owned not in [pid, *[parent.pid for parent in process.parents()]]:
    raise RuntimeError('Hermes update pause refused a gateway owned by another process')
ack = pause_gateway_for_update(home, timeout=8)
if not ack or not (ack.get('pausing') or ack.get('already_stopping')):
    raise RuntimeError('Hermes update pause was not acknowledged; update deferred')
try:
    process.wait(timeout=min(90, max(5, float(ack.get('drain_timeout', 30)) + 10)))
except psutil.TimeoutExpired:
    raise RuntimeError('Hermes is still draining; update deferred without force stopping it')
`

export async function pauseOwnedHermesForUpdate(python: string, home: string, pid: number, env: NodeJS.ProcessEnv): Promise<void> {
  await execute(python, ['-B', '-c', PAUSE, home, String(pid)], {
    env, windowsHide: true, timeout: 110_000, maxBuffer: 1024 * 1024,
  })
}
