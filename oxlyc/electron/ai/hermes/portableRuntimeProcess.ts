import { execFile, spawn, spawnSync, type ExecFileOptionsWithStringEncoding, type PromiseWithChild, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process';
import { promisify } from 'node:util';
import { mapPythonInvocation } from './portableRuntimeBinding';

export function execHermesPython(python: string, args: readonly string[], options: ExecFileOptionsWithStringEncoding = {}): PromiseWithChild<{ stdout: string; stderr: string }> {
  const invocation = mapPythonInvocation(python, args, options.env);
  return promisify(execFile)(invocation.command, invocation.args, { ...options, env: invocation.env });
}

export const spawnHermesPython: typeof spawn = ((python: string, args: readonly string[], options: SpawnOptions = {}) => {
  const invocation = mapPythonInvocation(python, args, options.env);
  return spawn(invocation.command, invocation.args, { ...options, env: invocation.env });
}) as typeof spawn;

export const spawnHermesPythonSync: typeof spawnSync = ((python: string, args: readonly string[], options: SpawnSyncOptions = {}) => {
  const invocation = mapPythonInvocation(python, args, options.env);
  return spawnSync(invocation.command, invocation.args, { ...options, env: invocation.env });
}) as typeof spawnSync;
