// Read native durable facts without importing Hermes helpers that acquire owners,
// prune leases, migrate databases, or start agents. One batch covers the project.
export const DESKTOP_BOT_SNAPSHOT = String.raw`
import hashlib, json, re, sqlite3, sys
from functools import lru_cache
from pathlib import Path
import psutil

root = Path(sys.argv[1]).resolve()
profiles = root / 'profiles'
out, errors, data, usage, chats = [], [], {}, {}, []
cutoff = float(sys.argv[2]) / 1000 if len(sys.argv) > 2 else 0

def read_json(p, default):
    if not p.exists(): return default
    if not p.resolve().is_relative_to(root): raise ValueError('record outside project')
    return json.loads(p.read_text(encoding='utf-8-sig'))

@lru_cache(maxsize=256)
def resolved(p):
    return Path(p).resolve()

def inside(p, base):
    return resolved(p).is_relative_to(resolved(base))

# Legacy unbound databases can report status, but never provide conversation text or links.
binding = read_json(root / 'oxlyc-project.json', {})
project = Path(sys.argv[1]).parent.parent.resolve()
bound = (len(sys.argv) > 3 and binding.get('projectId') == sys.argv[3]
         and Path(binding.get('directory', '')).resolve() == project
         and root == project / '.oxlyc' / 'hermes-bots-native')
if binding and not bound:
    print(json.dumps(dict(items=[], chats=[], errors=[], usage={})))
    sys.exit(0)

def main_chat(row, profile):
    if not bound or not row or row.get('parent_session_id') or row.get('hidden') or row.get('archived'): return False
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}', str(row.get('id') or '')): return False
    if row.get('profile_name') not in (None, '', profile): return False
    if row.get('started_at', 0) and row['started_at'] <= cutoff: return False
    if row.get('source') == 'desktop':
        return bool(row.get('cwd')) and resolved(row['cwd']) == project
    # Hermes 1.0's canonical local DM inherits Desktop's process CWD (the user's home).
    return (row.get('source') == 'local' and row.get('created_source') == 'desktop'
            and row.get('chat_type') == 'dm' and row.get('profile_name') == profile
            and bool(row.get('cwd')) and resolved(row['cwd']) in (project, resolved(Path.home())))

def decoded(value):
    try: return json.loads(value) if isinstance(value, str) else value
    except (ValueError, RecursionError): return None

def excerpt(work, key, text):
    if not isinstance(text, str): return
    text = text.strip()
    if re.match(r'^\[\s*{', text):
        parts = decoded(text)
        if not isinstance(parts, list): return
        text = ' '.join(p['text'] for p in parts if isinstance(p, dict) and p.get('type') in
                        ('text', 'input_text', 'output_text') and isinstance(p.get('text'), str))
    text = re.split(r'\n--- Attached Context ---|<system-reminder\b|\[END OF PRIOR CONTEXT', text, maxsplit=1, flags=re.I)[0]
    text = re.sub(r'<(think|thinking|reasoning|analysis)\b[^>]*>.*?(?:</\1>|$)', '', text, flags=re.I|re.S).strip()
    if re.search(r'</?(?:think|thinking|reasoning|analysis|tool_call|tool_result|system|developer)\b'
                 r'|^\s*(?:\[(?:system|important|internal|context compaction|context summary)\b|Message from |system:|developer:|Traceback |[{])'
                 r'|^Continue from the compressed conversation context above|reached the maximum number of tool-calling iterations'
                 r'|-----BEGIN [\w ]*PRIVATE KEY-----', text, re.I|re.M): return
    text = re.sub(r'(?i)(?<![a-z0-9_])(?:Bearer\s+|sk-|gh[pousr]_|xox[baprs]-)[^\s,;]+', '[redacted]', text)
    text = re.sub(r'''(?ix)(?:api[_-]?key|access[_-]?token|token|password|authorization|secret|密钥|密码)
                        ["']?\s*[:=：]\s*(?:"[^"]*"|'[^']*'|\S+)''', '[redacted]', text)
    text = re.sub(r'(?i)(?:https?://|file://|[a-z]:[\\/]|/(?:home|Users)/)\S+', '[…]', text)
    text = ' '.join(text.split())
    if not text: return
    limit = {'request':180, 'reply':320, 'error':200}[key]
    if len(text) > limit:
        if key != 'error': work[key+'Truncated'] = True
        text = text[:limit-1] + '…'
    work[key] = text

def latest_chat(conn, profile, sessions, columns, active):
    # Only a genuine, visible user turn can open a pair. An injected process notice
    # ends it, so a later autonomous response cannot be mistaken for the answer.
    if not bound or not {'display_kind','tool_calls'} <= columns: return
    visible = active + " AND COALESCE(display_kind,'')='' AND COALESCE(tool_name,'')='' AND COALESCE(tool_calls,'') IN ('','[]','null')"
    if 'tool_call_id' in columns: visible += " AND COALESCE(tool_call_id,'')=''"
    for user in conn.execute("SELECT id,session_id,timestamp,substr(content,1,8192) AS content FROM messages WHERE role='user' AND timestamp>?"
                             + visible + " ORDER BY id DESC LIMIT 100", (cutoff,)):
        sid = user['session_id']
        if not main_chat(sessions.get(sid), profile): continue
        started = int(user['timestamp'] * 1000)
        work = dict(source='chat', sessionId=sid, startedAt=started)
        excerpt(work, 'request', user['content'])
        if not work.get('request'): continue
        if 'finish_reason' in columns: visible += " AND COALESCE(finish_reason,'') IN ('stop','end_turn','completed','')"
        # Use the final assistant message before the next user turn, skipping intermediate tool turns.
        answer = conn.execute("""SELECT timestamp, substr(content,1,8192) FROM messages
             WHERE session_id=? AND id>? AND role='assistant' AND timestamp>=?
             AND id < COALESCE((SELECT MIN(id) FROM messages WHERE session_id=? AND id>? AND role='user'),9223372036854775807)"""
             + visible + " ORDER BY id DESC LIMIT 1", (sid, user['id'], user['timestamp'], sid, user['id'])).fetchone()
        if answer: excerpt(work, 'reply', answer[1])
        chats.append(dict(profile=profile, updatedAt=int(answer[0]*1000) if 'reply' in work else started, work=work))
        return

def requests_by_call(conn, acks, columns, active):
    # Correlate only the message argument, never the assistant's content or other tools' arguments.
    wanted = {(r['session_id'], r['tool_call_id']): r['id'] for r in acks if r.get('tool_call_id')}
    found = {}
    if not bound or not wanted or 'tool_calls' not in columns: return found
    for sid, mid, raw in conn.execute("""SELECT session_id,id,substr(tool_calls,1,65536) FROM messages
            WHERE role='assistant' AND timestamp>? AND tool_calls IS NOT NULL""" + active + " ORDER BY id DESC LIMIT 500", (cutoff,)):
        calls = decoded(raw)
        if not isinstance(calls, list): continue
        for call in calls:
            if not isinstance(call, dict): continue
            fn = call.get('function')
            key = (sid, str(call.get('id') or call.get('call_id')))
            if mid >= wanted.get(key, 0) or not isinstance(fn, dict) or fn.get('name') != 'message_agent': continue
            args = decoded(fn.get('arguments'))
            if isinstance(args, dict): found.setdefault(key, args.get('message'))
    return found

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

def completion_blocks(content):
    if not isinstance(content, str): return
    for block in re.split(r'\n\n(?=\[IMPORTANT: Background process )', content):
        match = re.match(r'^\[IMPORTANT: Background process (proc_[a-zA-Z0-9]+) [^\n]*\(exit code (-?\d+)(?:, SIGTERM)?\)', block)
        if not match: continue
        code = int(match[2])
        header, sep, body = block.partition('\nOutput:\n')
        payload = {}
        command = re.search(r'''^Command: ("[^"]+"|'[^']+'|\S+)\s+("[^"]+"|'[^']+'|\S+)\s+--(?:run-delivery|fan-out)(?:\s|$)''', header, re.M)
        if command and sep and body.endswith(']'):
            exe, script = (Path(arg.strip('"\x27').replace('\\','/')).name for arg in command.groups())
            if re.fullmatch(r'python(?:\d+(?:\.\d+)*)?(?:\.exe)?', exe, re.I) and script in ('bot_mode_dm.py', 'dm_delivery.py'):
                body = body[:-1].strip()
                parsed = decoded(body)
                if isinstance(parsed, dict): payload = parsed
                elif script == 'bot_mode_dm.py': payload['error' if code else 'reply'] = body
        yield match[1], code, payload

def read_profile(home, profile):
    if not inside(home, root) or home.is_symlink(): return
    db = home / 'state.db'
    if not db.exists(): return
    if db.is_symlink() or not inside(db, home): raise ValueError('database outside profile')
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
            usage[profile] = dict(available=True, inputTokens=row[0], outputTokens=row[1], totalTokens=row[0]+row[1])
        except sqlite3.Error:
            usage[profile] = dict(available=False, inputTokens=0, outputTokens=0, totalTokens=0)
        session_cols = {r[1] for r in conn.execute('PRAGMA table_info(sessions)')}
        fields = ['id', 'parent_session_id', 'last_activity_at', 'last_activity_description', 'source',
                  'created_source', 'cwd', 'profile_name', 'started_at', 'hidden', 'archived', 'chat_type']
        sessions = {r['id']: dict(r) for r in conn.execute('SELECT '+','.join(f for f in fields if f in session_cols)+' FROM sessions')}
        columns = {r[1] for r in conn.execute('PRAGMA table_info(messages)')}
        active = ''.join(f' AND COALESCE({name},{flag})={flag}' for name, flag in
                         [('active',1), ('compacted',0), ('_compressed_summary',0)] if name in columns)
        latest_chat(conn, profile, sessions, columns, active)
        call_id = ',tool_call_id' if 'tool_call_id' in columns else ''
        acks = [dict(r) for r in conn.execute("SELECT id,session_id,content,timestamp" + call_id +
                " FROM messages WHERE role='tool' AND tool_name='message_agent' AND timestamp>?" + active + " ORDER BY id DESC LIMIT 500", (cutoff,))]
        requests = requests_by_call(conn, acks, columns, active)
        completions = {}
        if acks and 'display_kind' in columns:
            for sid, content, at in conn.execute("""SELECT session_id,substr(content,1,65536),timestamp FROM messages
                    WHERE role='user' AND display_kind='process_complete' AND timestamp>?""" + active + " ORDER BY id DESC LIMIT 500", (cutoff,)):
                for pid, code, payload in completion_blocks(content):
                    completions.setdefault(pid, dict(code=code, at=at, session=sid, payload=payload))
    finally: conn.close()
    leases = read_json(home / 'runtime/active_sessions.json', {}).get('entries', [])
    processes = read_json(home / 'processes.json', [])
    data[profile] = dict(home=home, sessions=sessions, acks=acks, requests=requests, completions=completions, leases=leases, processes=processes)

if profiles.exists():
    for home in [root, *profiles.iterdir()]:
        profile = 'default' if home == root else home.name
        if home != root and (profile == 'default' or not home.is_dir() or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}', profile)): continue
        try: read_profile(home, profile)
        except Exception:
            errors.append(profile)
            usage[profile] = dict(available=False, inputTokens=0, outputTokens=0, totalTokens=0)

def acknowledgements(source):
    for message in source['acks']:
        value = decoded(message['content'])
        if not isinstance(value, dict): continue
        entries = value.get('fan_out') or [value]
        if isinstance(entries, list):
            for entry in entries:
                if isinstance(entry, dict): yield message, entry, value.get('process_id') if entry is not value else None

states = {'settled':'responded', 'failed':'error', 'cancelled':'stopped', 'ambiguous':'unknown', 'queued':'queued'}
terminal = ('responded', 'error', 'stopped')

def read_ticket(target_data, did, sender):
    home = target_data['home']
    path = home / 'runtime/bot_live_delivery' / (did + '.json')
    # The basename is a validated hex id. Verify the shared directory once per
    # batch and reject links, avoiding repeated realpath walks of every receipt.
    if resolved(path.parent) != path.parent or path.is_symlink(): return {}
    try:
        with path.open(encoding='utf-8-sig') as stream: ticket = json.load(stream)
    except FileNotFoundError: return {}
    if (not isinstance(ticket, dict) or ticket.get('delivery_id') != did
        or resolved(ticket.get('profile_home', '')) != resolved(home)): return {}
    author = ticket.get('author')
    if author is not None and (not isinstance(author, dict) or author.get('id') != 'bot:' + sender): return {}
    return ticket

for sender, source in data.items():
    seen = set()
    for message, ack, group_pid in acknowledgements(source):
        target = str(ack.get('to', '')).removeprefix('@')
        if target == 'hermes' and target not in data: target = 'default'
        did, pid = str(ack.get('delivery_id')), str(ack.get('process_id') or group_pid or '')
        if target not in data or not re.fullmatch(r'[a-fA-F0-9]{32,64}', did): continue
        if pid and not re.fullmatch(r'proc_[a-zA-Z0-9]+', pid): continue
        if ack.get('status') not in ('queued', 'claimed'): continue
        key = (target, did)
        if key in seen: continue
        seen.add(key)
        target_data = data[target]
        state, at, session, payload = 'unknown', float(message['timestamp']), '', {}
        completion = source['completions'].get(pid)
        if completion and completion['at'] >= at:
            # Compression preserves the original ack's owner; completion may be on its descendant.
            chain, current = set(), completion['session']
            while current and current not in chain:
                chain.add(current); current = source['sessions'].get(current, {}).get('parent_session_id')
            result = completion['payload']
            if group_pid:
                replies = result.get('replies')
                result = next((x for x in replies if isinstance(x, dict) and x.get('delivery_id') == did
                               and x.get('to') == ack.get('to')), None) if isinstance(replies, list) else None
            if message['session_id'] in chain and result is not None and result.get('delivery_id', did) == did:
                payload, at = result, completion['at']
                # A Hermes 1.0 runner can exit 0 while the work is still queued or claimed.
                status = payload.get('status')
                state = states.get(status, 'unknown') if status else ('responded' if completion['code'] == 0 else 'error')
        ticket = {}
        try:
            ticket = read_ticket(target_data, did, sender)
            session = ticket.get('session_id') or ''
            status = ticket.get('status')
            if status and (state not in terminal or states.get(status) in terminal):
                state = states.get(status, 'unknown')
                if state in terminal: at = max(at, float(ticket.get('completed_at') or 0) / 1e9)
        except Exception: errors.append(target)
        if not pid and not ticket: continue
        if state not in terminal:
            for lease in target_data['leases']:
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
        item = dict(sender=sender, senderSession=message['session_id'], profile=target, sessionId=session,
                    deliveryId=did, processId=pid, state=state, updatedAt=int(at * 1000))
        sid = message['session_id']
        if main_chat(source['sessions'].get(sid), sender):
            work = dict(source='dispatch', sender=sender, senderSessionId=sid, startedAt=int(message['timestamp'] * 1000))
            receiver = main_chat(target_data['sessions'].get(session), target)
            if receiver: work['sessionId'] = session
            # The delivery file is recipient-owned. Only show its text with a matching author.
            record = ticket if ticket.get('author') and (not session or receiver) else {}
            request = source['requests'].get((sid, message.get('tool_call_id')))
            if not request and isinstance(record.get('message'), str):
                request = re.sub(r'^Message from [^\n]*?:\s*(?:\[no reply needed\]\s*)?', '', record['message'], count=1)
            excerpt(work, 'request', request)
            if state in ('responded', 'error'):
                field = 'reply' if state == 'responded' else 'error'
                excerpt(work, field, record.get(field) or payload.get(field))
            item['work'] = work
        out.append(item)

print(json.dumps({'items':out, 'chats':chats, 'errors':sorted(set(errors)), 'usage':usage}, ensure_ascii=True))
`;
