import { Buffer } from 'node:buffer';
import { expect, test, vi } from 'vitest';
import { listApiProjects } from '../resources/doubao-bridge/upstream/list-services.mjs';
import { parseSessionSnapshot } from '../resources/doubao-bridge/upstream/storage.mjs';

function readTitle(title) {
  const bytes = Buffer.from(title);
  return parseSessionSnapshot(Buffer.concat([
    Buffer.from('conversation_id123456789012name'),
    Buffer.from([0x22, bytes.length]),
    bytes,
  ]))[0]?.title;
}

test('snapshot titles remove NUL and reject internal control characters except tab and line breaks', () => {
  for (let code = 0; code < 32; code++) {
    const title = 'left' + String.fromCharCode(code) + 'right';
    expect(readTitle(title)).toBe(code === 0 ? 'leftright' : [9, 10, 13].includes(code) ? title : undefined);
  }
  expect(readTitle('场景🎬')).toBe('场景🎬');
});

test('project listing follows the cursor, merges repeated projects, and stops on the final page', async () => {
  const page = (id, more) => ({ list_projects_downlink_body: {
    has_more: more, next_cursor: 'next', projects: [{ status: 1, project_id: 1 }, { status: 1, project_id: id }],
  } });
  const imRequest = vi.fn().mockResolvedValueOnce(page(2, true)).mockResolvedValueOnce(page(3, false));
  expect((await listApiProjects({ imRequest })).map(p => p.id)).toEqual(['1', '2', '3']);
  expect(imRequest).toHaveBeenCalledTimes(2);
  expect(imRequest.mock.calls[1][3].cursor).toBe('next');
  imRequest.mockResolvedValue(page(2, true));
  await expect(listApiProjects({ imRequest })).rejects.toMatchObject({ code: 'project_pagination_invalid' });
});
