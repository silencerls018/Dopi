import { describe, expect, it } from 'vitest';
import { supersededCrewTaskIds } from './crewTaskSupersession';

function fixture() {
  const rows = [
    { id: 'root', assignee: 'film-director', status: 'done' },
    { id: 'camera', assignee: 'cinematographer', status: 'blocked', parents: ['root'], body: 'root_task_id: root' },
    { id: 'light', assignee: 'gaffer', status: 'done', parents: ['root'] },
    { id: 'old-final', assignee: 'film-director', status: 'todo', parents: ['camera', 'light'], body: 'stage: final_synthesis\nroot_task_id: root' },
    { id: 'revision', assignee: 'film-director', status: 'done', body: 'stage: director_revision\nsource_root_task_id: root' },
    { id: 'new-camera', assignee: 'cinematographer', status: 'running', parents: ['revision'] },
    { id: 'new-light', assignee: 'gaffer', status: 'done', parents: ['revision'] },
    { id: 'new-final', assignee: 'film-director', status: 'todo', parents: ['new-camera', 'new-light'], body: 'stage: final_synthesis' },
  ];
  return rows.map(row => ({ ...row, project_id: 'p1' }));
}
describe('explicit revision handover', () => {
  it('retires obsolete pending final from display only after a real replacement graph exists', () => {
    const tasks = fixture();
    expect(supersededCrewTaskIds(tasks)).toEqual(new Set(['camera', 'old-final']));
    expect(tasks.find(t => t.id === 'old-final')?.status).toBe('todo');
    expect(supersededCrewTaskIds(tasks.filter(t => t.id !== 'new-final'))).not.toContain('old-final');
  });
  it('does not hide running work, unfinished handover, or other projects', () => {
    for (const [id, field, value] of [['old-final', 'status', 'running'], ['revision', 'status', 'running'], ['revision', 'project_id', 'p2']] as const) {
      const tasks = fixture();
      tasks.find(t => t.id === id)![field] = value;
      expect(supersededCrewTaskIds(tasks)).not.toContain('old-final');
    }
  });
});
