import { validateCrewWorkflowIntegrity } from './crewWorkflowIntegrity';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { graph } from './crewContractTestFixtures';
import { validateCrewSubmission } from './crewSubmissionGate';

afterEach(() => vi.unstubAllEnvs());
function proposal(id = 't_root') {
  vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', '0');
  const input = graph();
  for (const task of input.tasks) task.parents = input.links.filter(link => link.child_id === task.id).map(link => link.parent_id!);
  const result = id === 't_final' ? JSON.parse(input.tasks.find(task => task.id === id)!.result!) : { text: '保留原草稿，不检查创作质量' };
  return { taskId: id, tasks: input.tasks, result, metadata: {}, workerSessionId: 'real-worker' };
}
describe('dispatch survives disabled editorial acceptance', () => {
  it('allows existing content on a real department graph', () => {
    expect(validateCrewSubmission(proposal()).ok).toBe(true);
    expect(validateCrewSubmission(proposal('t_final')).ok).toBe(true);
  });
  it('does not force an art card through the obsolete three-department rule', () => {
    const input = proposal();
    input.tasks.find(task => task.id === input.taskId)!.body = 'stage: root_orchestration\ntask_kind: video_prompt\nrequired_departments: gaffer,cinematographer';
    input.tasks = input.tasks.filter(task => task.assignee !== 'production-designer');
    expect(validateCrewSubmission(input).ok).toBe(true);
    input.tasks.find(task => task.id === input.taskId)!.body = 'stage: root_orchestration\ntask_kind: video_prompt\nrequired_departments: gaffer,cinematographer,production-designer';
    expect(validateCrewSubmission(input).ok).toBe(false);
  });
  it('rejects director drafts replacing departments', () => {
    const input = proposal();
    for (const task of input.tasks) if (task.assignee === 'gaffer') task.assignee = 'film-director';
    expect(validateCrewSubmission(input).ok).toBe(false);
  });
  it('rejects downstream cards becoming root prerequisites', () => {
    const input = proposal();
    input.tasks.find(task => task.id === input.taskId)!.parents = ['t_final'];
    expect(validateCrewSubmission(input).ok).toBe(false);
  });
  it('rejects final synthesis before a department has delivered', () => {
    const input = proposal('t_final');
    input.tasks.find(task => task.assignee === 'gaffer')!.status = 'running';
    expect(validateCrewSubmission(input).ok).toBe(false);
  });
});


describe('completed optional art prerequisite', () => {
  function tasks() {
    return [
      { id: 'root', assignee: 'film-director', status: 'done', result: '{}', parents: [], body: 'stage: root_orchestration\ntask_kind: video_prompt\ncreative_workflow: director-acting-dp/v1' },
      { id: 'actor', assignee: 'gaffer', status: 'done', result: '{}', parents: ['root'] },
      { id: 'dp', assignee: 'cinematographer', status: 'done', result: '{}', parents: ['root', 'actor'] },
      { id: 'art', assignee: 'production-designer', status: 'done', result: '{}', parents: ['root'] },
      { id: 'final', assignee: 'oxlyc-program-assembly', status: 'ready', parents: ['actor', 'dp', 'art'], body: 'stage: final_synthesis\ncreative_workflow: director-acting-dp/v1' },
    ]
  }
  it('allows completed same-root art without changing camera truth sources', () => {
    const rows = tasks()
    expect(validateCrewWorkflowIntegrity(rows[4], rows)).toEqual([])
  })
  it('does not bypass an unfinished or foreign-root extra prerequisite', () => {
    for (const kind of ['unfinished', 'foreign']) {
      const rows = tasks()
      if (kind === 'unfinished') rows[3].status = 'running'
      else rows[3].parents = ['other-root']
      expect(validateCrewWorkflowIntegrity(rows[4], rows)).not.toEqual([])
    }
  })
})
