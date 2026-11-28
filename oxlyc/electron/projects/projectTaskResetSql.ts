// One SQLite transaction per board. Explicit project matching also supports the legacy shared board.
export const PROJECT_TASK_RESET_SQL = String.raw`
import json, sqlite3, sys, re
from pathlib import Path

request = json.loads(sys.argv[1])
db = Path(request['databasePath']).resolve()
backup = Path(request['backupPath']).resolve()
if not db.is_file():
    print(json.dumps({'deleted': 0, 'taskIds': []})); sys.exit(0)
conn = sqlite3.connect(db.as_uri() + '?mode=rw', uri=True, timeout=10, isolation_level=None)
conn.row_factory = sqlite3.Row
project = request['projectId']
def owned(row):
    values = dict(row)
    # An explicit foreign owner always wins over a legacy body/session hint.
    if values.get('project_id') and values['project_id'] != project: return False
    if not request['legacy']: return True
    if values.get('project_id') == project: return True
    if str(values.get('session_id') or '').startswith('oxlyc:role:' + project + ':'): return True
    body = str(values.get('body') or '')
    if re.search(r'^project_id:\s*' + re.escape(project) + r'\s*$', body, re.M): return True
    try: return json.loads(body).get('project_id') == project
    except (ValueError, AttributeError): return False
try:
    conn.execute('BEGIN IMMEDIATE')
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if request.get('restore'):
        # Restore only the deleted project's rows; other projects may have written since reset.
        source = sqlite3.connect(backup.as_uri() + '?mode=ro', uri=True)
        source.row_factory = sqlite3.Row
        try:
            tasks = [row for row in source.execute('SELECT * FROM tasks') if owned(row)]
            ids = {row['id'] for row in tasks}
            for table in ('tasks', 'task_links', 'task_comments', 'task_events', 'task_runs', 'task_attachments', 'kanban_notify_subs'):
                if table not in tables: continue
                for row in (tasks if table == 'tasks' else source.execute('SELECT * FROM ' + table)):
                    related = table == 'tasks' or (row['parent_id'] in ids or row['child_id'] in ids if table == 'task_links' else row['task_id'] in ids)
                    if not related: continue
                    columns = ','.join('"' + column + '"' for column in row.keys())
                    conn.execute('INSERT OR IGNORE INTO ' + table + '(' + columns + ') VALUES (' + ','.join('?' for _ in row) + ')', tuple(row))
        finally: source.close()
        conn.execute('COMMIT')
        print(json.dumps({'restored': True})); sys.exit(0)
    rows = list(conn.execute('SELECT * FROM tasks')) if 'tasks' in tables else []
    rows = [row for row in rows if owned(row)]
    if any(row['status'] == 'running' or dict(row).get('worker_pid') for row in rows):
        raise RuntimeError('当前项目还有运行中的任务，请先停止任务，再清空记录')
    # Hold the write reservation while a separate read connection takes a consistent backup.
    source = sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)
    destination = sqlite3.connect(backup)
    try:
        source.backup(destination)
        if destination.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise RuntimeError('看板备份校验失败，未清空记录')
    finally:
        source.close(); destination.close()
    ids = [row['id'] for row in rows]
    for task_id in ids:
        for table in ('task_links', 'task_comments', 'task_events', 'task_runs', 'task_attachments', 'kanban_notify_subs'):
            if table not in tables: continue
            if table == 'task_links':
                conn.execute('DELETE FROM task_links WHERE parent_id=? OR child_id=?', (task_id, task_id))
            else:
                conn.execute('DELETE FROM ' + table + ' WHERE task_id=?', (task_id,))
        conn.execute('DELETE FROM tasks WHERE id=?', (task_id,))
    conn.execute('COMMIT')
    print(json.dumps({'deleted': len(ids), 'taskIds': ids}))
finally:
    if conn.in_transaction: conn.execute('ROLLBACK')
    conn.close()
`;
