import { isMap, parseDocument } from 'yaml';

/** Preserve Hermes' dispatcher settings; the app does not choose its workflow. */
export function ensureCrewDispatcherConfig(text: string): string {
  return text;
}

/** One-time migration of settings previously forced by Oxlyc. */
export function retireLegacyCrewDispatcherConfig(text: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.get('kanban'))) return text;
  if (doc.getIn(['kanban', 'auto_decompose']) !== false) return text;
  doc.deleteIn(['kanban', 'auto_decompose']);
  if (doc.getIn(['kanban', 'orchestrator_profile']) === 'film-director'
      && doc.getIn(['kanban', 'default_assignee']) === 'film-director') {
    doc.deleteIn(['kanban', 'orchestrator_profile']);
    doc.deleteIn(['kanban', 'default_assignee']);
  }
  const kanban = doc.get('kanban');
  if (isMap(kanban) && kanban.items.length === 0) doc.delete('kanban');
  return doc.toString();
}
