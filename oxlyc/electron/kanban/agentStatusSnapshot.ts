/** Read-only, project-bound snapshot. Native `kanban list` omits run IDs and
 * dependency edges (and may promote tasks); status display must do neither. */
export const AGENT_STATUS_SNAPSHOT = String.raw`
import hashlib, json, sqlite3, sys
from pathlib import Path
from contextlib import closing

def read_board(database):
    database = Path(database).resolve()
    project = None
    manifest = database.parent / 'board.json'
    if manifest.is_file() and database.parent.name.startswith('oxlyc-'):
        data = json.loads(manifest.read_text(encoding='utf-8'))
        candidate = data.get('project_id')
        if isinstance(candidate, str) and database.parent.name == 'oxlyc-' + hashlib.sha256(candidate.encode()).hexdigest()[:20]:
            project = candidate
    with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=5)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute('PRAGMA query_only=ON')
        conn.execute('BEGIN')
        tasks = [dict(row) for row in conn.execute("SELECT * FROM tasks WHERE status != 'archived'")]
        parents = {}
        for row in conn.execute('SELECT parent_id,child_id FROM task_links'):
            parents.setdefault(row['child_id'], []).append(row['parent_id'])
        reasons = {row['task_id']: row['summary'] for row in conn.execute('''
            SELECT r.task_id,r.summary FROM task_runs r
            JOIN (SELECT task_id,MAX(id) id FROM task_runs GROUP BY task_id) latest ON latest.id=r.id
            WHERE r.status='blocked' OR r.outcome='blocked'
        ''')}
        for task in tasks:
            # Older Hermes create calls left this column null. Derive display-only
            # ownership from the verified board, never from the currently open tab.
            if not task.get('project_id') and project:
                task['project_id'] = project
            task['parents'] = parents.get(task['id'], [])
            if task['status'] in ('blocked','triage'):
                task['block_reason'] = reasons.get(task['id'])
        return tasks

if len(sys.argv) == 2:
    print(json.dumps(read_board(sys.argv[1]), ensure_ascii=False))
else:
    snapshots = []
    for database in sys.argv[1:]:
        try:
            snapshots.append({'tasks': read_board(database)})
        except Exception as error:
            snapshots.append({'error': str(error)})
    print(json.dumps(snapshots, ensure_ascii=False))
`;
