import { describe, expect, it } from 'vitest';
import { formatCrewCreationRatio, readCrewCreationRatio } from './crewCreationRatio';

describe('crewCreationRatio', () => {
  it('reads creation/idle counts and ratio from model-progress', () => {
    const ratio = readCrewCreationRatio({
      tool_ratio: { creation_tools: 3, idle_tools: 1, last_tool: 'kanban_save_draft' },
    });
    expect(ratio).toEqual({
      creation_tools: 3,
      idle_tools: 1,
      last_tool: 'kanban_save_draft',
      ratio: 0.75,
    });
    expect(formatCrewCreationRatio(ratio)).toContain('75%');
  });

  it('returns null on missing or invalid progress without throwing', () => {
    expect(readCrewCreationRatio(null)).toBeNull();
    expect(readCrewCreationRatio({})).toBeNull();
    expect(readCrewCreationRatio({ tool_ratio: { creation_tools: -1, idle_tools: 0 } })).toBeNull();
    expect(formatCrewCreationRatio(null)).toBe('');
  });

  it('treats zero total as null ratio', () => {
    expect(readCrewCreationRatio({ tool_ratio: { creation_tools: 0, idle_tools: 0 } })?.ratio).toBeNull();
  });
});
