// A conversation can still be Work while the last message says agent_mode=2.
// Neither the last message nor the local/cloud runtime identifies the saved mode.
export function storedConversationMode(conversation) {
  const fields = [conversation?.conv_extra, conversation?.extra];
  let mode;
  for (const field of fields) {
    if (field == null || field === '') continue;
    let value;
    try { value = typeof field === 'string' ? JSON.parse(field) : field; }
    catch { return 'unknown'; }
    const id = value?.mode_id;
    if (id == null) continue;
    const current = id === 1 || id === '1' ? 'chat' : id === 3 || id === '3' ? 'work' : 'unknown';
    if (mode && mode !== current) return 'unknown';
    mode = current;
  }
  return mode ?? 'unknown';
}
