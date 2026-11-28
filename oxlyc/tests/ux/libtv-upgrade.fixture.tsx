import React from 'react';
import { createRoot } from 'react-dom/client';
import { LibtvCard, type LibtvStatus } from '../../src/ui/onboarding/LibtvCard';
import NodeVideoFrameToolbar from '../../src/workbench/generationCanvas/nodes/NodeVideoFrameToolbar';
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore';
import { setActiveWorkbenchProjectSaveTarget } from '../../src/workbench/project/workbenchProjectSession';
import { setActiveProjectCanvasIdentity } from '../../src/workbench/project/projectCanvasIdentity';
import { setAppLocale } from '../../src/i18n';
import { getDesktopBridge } from '../../src/desktop/bridge';
import '../../src/theme/oxlyc-tokens.css';

setAppLocale('zh-CN');
document.documentElement.setAttribute('data-mantine-color-scheme', 'dark');
setActiveWorkbenchProjectSaveTarget({ projectId: 'fixture-project', projectName: 'Fixture', canPersist: () => false, saveProject: async record => record, onSaved: () => undefined });
setActiveProjectCanvasIdentity({ id: 'fixture-canvas', name: 'Fixture' });
const store = useGenerationCanvasStore.getState();
const source = store.addNode({ kind: 'video', title: 'Seedance 2.5 样片', categoryId: 'shots', meta: { vendorKey: 'libtv-live' } });
store.updateNode(source.id, { result: { id: 'source-result', type: 'video', url: 'oxlyc-local://asset/fixture-project/source.mp4', providerUrl: 'https://libtv-res.liblib.art/source.mp4', createdAt: Date.now() } });
Object.assign(window, { libtvUpgradeFixture: { locale: setAppLocale, state: () => useGenerationCanvasStore.getState().nodes, switchCanvas: (id: string) => setActiveProjectCanvasIdentity({ id, name: id }) } });
function App() {
  const node = useGenerationCanvasStore(state => state.nodes.find(row => row.id === source.id)!);
  const [status, setStatus] = React.useState<LibtvStatus | null>(null);
  const refresh = () => { void getDesktopBridge()?.libtv?.status().then(setStatus); };
  React.useEffect(refresh, []);
  return <main style={{ width: 'min(720px, calc(100vw - 32px))', margin: '40px auto', color: 'var(--oxlyc-ink)' }}>
    <LibtvCard status={status} onChanged={refresh} defaultExpanded />
    <div style={{ position: 'relative', height: 200, marginTop: 100 }}><NodeVideoFrameToolbar node={node} downloading={false} onDownload={() => undefined} onOpenProvenance={() => undefined} /></div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
