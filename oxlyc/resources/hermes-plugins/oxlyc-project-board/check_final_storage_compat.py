"""Open historical result rows in real, isolated Hermes boards and verify exact readback."""
from contextlib import closing
import copy
import hashlib
import json
import os
from pathlib import Path
import sys


def main():
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(sys.argv[1]).resolve(strict=True)))
    root = Path(sys.argv[2])
    for key in list(os.environ):
        if key.startswith('HERMES_'):
            del os.environ[key]
    os.environ['HERMES_HOME'] = str(root)
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from tools.kanban_tools import _handle_show

    fixture = json.loads((root / 'fixture.json').read_text(encoding='utf8'))
    row = next(task for task in fixture['tasks'] if task['id'] == fixture['finalTaskId'])
    sws = json.loads(row['result'])
    prompt = '原件里有“引号”、"号牌"和换行。\n候车人：他应该不会来了。'
    two_variants = copy.deepcopy(sws)
    two_variants['schema'] = 'final-video-prompts/v2'
    two_variants['variants']['30s'][0]['prompt'] = prompt
    first = dict(two_variants['variants']['30s'][0], unit_id='15s-001', prompt=prompt + '\n等灯灭。')
    two_variants['variants']['15s'] = [first]
    single = dict(schema='final-prompt/v1', script_title='等待戏', first_actor='候车人', prompt=prompt)
    completed = []
    for label, payload in [('single', single), ('two-variants', two_variants), ('sws', sws)]:
        project = 'storage-' + label
        board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
        kb.create_board(board, name=project, project_id=project, default_workdir=str(root))
        encoded = json.dumps(payload, ensure_ascii=False)
        # Existing installations already contain native done rows. Seed the
        # historical data shape, then use Hermes' normal reader with plugins off.
        with closing(connect(board=board)) as conn, conn:
            conn.execute('INSERT INTO tasks(id,title,body,assignee,status,result,project_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                         (row['id'], row['title'], row['body'], row['assignee'], 'done', encoded, project, 1))
        actual = json.loads(_handle_show({'task_id': row['id'], 'board': board}))['task']
        assert actual['status'] == 'done' and actual['result'] == encoded
        completed.append(dict(boardId=board, projectId=project, task=actual, expected=payload))
    (root / 'completed.json').write_text(json.dumps(completed, ensure_ascii=False), encoding='utf8')


if __name__ == '__main__':
    main()
