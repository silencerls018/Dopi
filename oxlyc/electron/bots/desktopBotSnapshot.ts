// Read native durable facts without importing Hermes helpers that acquire owners,
// prune leases, migrate databases, or start agents. One batch covers the project.
export const DESKTOP_BOT_SNAPSHOT = String.raw`
import hashlib, json, re, sqlite3, sys, time
from pathlib import Path
import psutil

root = Path(sys.argv[1]).resolve()
now = time.time()
profiles = root / 'profiles'
out, errors, data, usage = [], [], {}, {}
cutoff = float(sys.argv[2]) / 1000 if len(sys.argv) > 2 else 0

def read_json(p, default):
    if not p.exists(): return default
    if not p.resolve().is_relative_to(root): raise ValueError('record outside project')
    return json.loads(p.read_text(encoding='utf-8-sig'))

def inside(p, base):
    return p.resolve().is_relative_to(base.resolve())

def alive(entry, checkpoint=False):
    try:
        expected = entry.get('host_start_time') if checkpoint else entry.get('process_start_time')
        if not expected: return None
        if checkpoint: expected = float(expected) / 100
        proc = psutil.Process(int(entry['pid']))
        return proc if abs(proc.create_time() - float(expected)) < 2 else None
    except (psutil.NoSuchProcess, psutil.AccessDenied, ValueError, KeyError): return None

def delivery_of(proc):
    try:
        args = proc.cmdline()
        i = args.index('--query-file')
        return hashlib.sha256(str(Path(args[i+1]).resolve()).encode()).hexdigest()
    except (psutil.Error, ValueError, IndexError): return None

def activity(row):
    value = str(row.get('last_activity_description') or '').lower()
    if 'retry' in value or 'retrying' in value: return 'retrying'
    if 'waiting for' in value and ('response' in value or 'stream' in value): return 'model'
    if 'tool' in value: return 'tool'
    return 'running'

def read_profile(home):
    if not inside(home, root) or home.is_symlink(): return
    db = home / 'state.db'
    if not db.exists(): return
    if not inside(db, home): raise ValueError('database outside profile')
    conn = sqlite3.connect(db.as_uri() + '?mode=ro', uri=True, timeout=1)
    conn.row_factory = sqlite3.Row
    try:
        # Same scope/counting as official hermes_state_usage.usage_totals():
        # root, non-archived, non-empty sessions. No cache/reasoning double count.
        # Keep usage failure separate so older schemas never hide work status.
        try:
            row = conn.execute('''SELECT COALESCE(SUM(input_tokens),0), COALESCE(SUM(output_tokens),0)
                FROM sessions WHERE parent_session_id IS NULL AND message_count >= 1
                AND COALESCE(archived,0)=0 AND started_at > ?''', (cutoff,)).fetchone()
            usage[home.name] = dict(available=True, inputTokens=row[0], outputTokens=row[1], totalTokens=row[0]+row[1])
        except sqlite3.Error:
            usage[home.name] = dict(available=False, inputTokens=0, outputTokens=0, totalTokens=0)
        sessions = {r['id']: dict(r) for r in conn.execute('SELECT id, parent_session_id, last_activity_at, last_activity_description FROM sessions')}
        acks = [dict(r) for r in conn.execute("SELECT id, session_id, content, timestamp FROM messages WHERE role='tool' AND tool_name='message_agent' ORDER BY id DESC LIMIT 500")]
        completions = {}
        for r in conn.execute("SELECT session_id, content, timestamp FROM messages WHERE role='user' AND display_kind='process_complete' ORDER BY id DESC LIMIT 500"):
            for match in re.finditer(r'^\[IMPORTANT: Background process (proc_[a-zA-Z0-9]+) [^\n]*\(exit code (-?\d+)(?:, SIGTERM)?\)', r['content'] or '', re.M):
                completions.setdefault(match[1], {'code': int(match[2]), 'at': r['timestamp'], 'session': r['session_id']})
    finally: conn.close()
    leases = read_json(home / 'runtime/active_sessions.json', {}).get('entries', [])
    processes = read_json(home / 'processes.json', [])
    data[home.name] = dict(home=home, sessions=sessions, acks=acks, completions=completions, leases=leases, processes=processes)

if profiles.exists():
    for home in profiles.iterdir():
        if not home.is_dir() or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}', home.name): continue
        try: read_profile(home)
        except Exception:
            errors.append(home.name)
            usage[home.name] = dict(available=False, inputTokens=0, outputTokens=0, totalTokens=0)

for sender, source in data.items():
    seen = set()
    for message in source['acks']:
        try: ack = json.loads(message['content'])
        except (ValueError, TypeError): continue
        if not isinstance(ack, dict): continue
        target = str(ack.get('to', '')).removeprefix('@')
        did, pid = ack.get('delivery_id'), ack.get('process_id')
        if target not in data or not re.fullmatch(r'[a-fA-F0-9]{32,64}', str(did)) or not re.fullmatch(r'proc_[a-zA-Z0-9]+', str(pid)): continue
        if ack.get('status') not in ('queued', 'claimed'): continue
        key = (target, did)
        if key in seen: continue
        seen.add(key)
        target_data = data[target]
        state, at, session = 'unknown', float(message['timestamp']), ''
        completion = source['completions'].get(pid)
        if completion and completion['at'] >= at:
            # Compression preserves the original ack's owner; completion may be on its descendant.
            chain, current = set(), completion['session']
            while current and current not in chain:
                chain.add(current); current = source['sessions'].get(current, {}).get('parent_session_id')
            if message['session_id'] in chain:
                state, at = ('responded' if completion['code'] == 0 else 'error'), completion['at']
        if state == 'unknown':
            ticket = None
            try:
                ticket = read_json(target_data['home'] / 'runtime/bot_live_delivery' / (did + '.json'), None)
                if ticket and ticket.get('delivery_id') == did and Path(ticket.get('profile_home', '')).resolve() == target_data['home'].resolve():
                    status = ticket.get('status')
                    session = ticket.get('session_id', '')
                    state = {'settled':'responded', 'failed':'error', 'cancelled':'stopped', 'ambiguous':'unknown', 'queued':'queued'}.get(status, 'unknown')
                    if state in ('responded', 'error', 'stopped'): at = float(ticket.get('completed_at', at * 1e9)) / 1e9
            except Exception: errors.append(target)
            for lease in target_data['leases']:
                if state in ('responded', 'error', 'stopped'): break
                proc = alive(lease)
                if not proc: continue
                same_cli = delivery_of(proc) == did
                same_live = bool(session and lease.get('session_id') == session and ticket and ticket.get('lease_id') == lease.get('lease_id') and ticket.get('status') == 'claimed')
                if not (same_cli or same_live): continue
                session = lease.get('session_id', '')
                row = target_data['sessions'].get(session, {})
                state = activity(row)
                at = max(at, float(row.get('last_activity_at') or 0))
                break
            if state == 'unknown':
                for record in source['processes']:
                    if record.get('session_id') == pid and record.get('pid_scope') == 'host' and alive(record, True):
                        state = 'queued'; break
        out.append(dict(sender=sender, senderSession=message['session_id'], profile=target, sessionId=session,
                        deliveryId=did, processId=pid, state=state, updatedAt=int(at * 1000)))

print(json.dumps({'items':out, 'errors':sorted(set(errors)), 'usage':usage}, ensure_ascii=True))
`;
