// Kept byte-stable for the packaged desktop CSP hash.
export const reportClient = `// The frame has an opaque origin. It can send only named navigation intents after an actual click.
function viewerClient() {
    const channel = document.querySelector('meta[name=dopi-report-channel]').content;
    function send(action, value = '') { parent.postMessage({ channel, action, value }, '*'); }
    document.addEventListener('click', event => {
        if (!event.isTrusted || !(event.target instanceof Element))
            return;
        const button = event.target.closest('button[data-dopi-action]');
        if (button?.dataset.dopiAction)
            send(button.dataset.dopiAction, button.dataset.dopiValue);
    });
    document.addEventListener('keydown', event => {
        if (event.isTrusted && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
            event.preventDefault();
            send('close');
        }
    });
    const updates = new MessageChannel();
    updates.port1.onmessage = event => {
        const data = event.data;
        if (data?.channel !== channel)
            return;
        if (data.type === 'theme' && (data.scheme === 'light' || data.scheme === 'dark')) {
            document.documentElement.dataset.theme = data.scheme;
            return;
        }
        if (data.type === 'scene' && typeof data.id === 'string') {
            const jump = Array.from(document.querySelectorAll('.jump[data-mode="scene"]')).find(b => b.dataset.key === data.id);
            if (jump) {
                jump.click();
                return;
            }
            const group = JSON.parse(document.getElementById('group-data').textContent).scene.find((g) => g.key === data.id);
            if (!group)
                return;
            document.querySelector('[data-view="scene"]')?.click();
            const label = [group.eyebrow, group.title].filter(Boolean).join('\u3000');
            Array.from(document.querySelectorAll('#directory .entry')).find(b => b.firstElementChild?.textContent === label)?.click();
        }
        if (data.type !== 'assets' || !Array.isArray(data.assets))
            return;
        const byId = new Map(data.assets.map((item) => [item.id, item]));
        for (const root of [document, ...Array.from(document.querySelectorAll('template'), t => t.content)]) {
            for (const box of Array.from(root.querySelectorAll('[data-dopi-asset]'))) {
                const item = byId.get(box.dataset.dopiAsset);
                if (!item)
                    continue;
                box.querySelector('span').textContent = item.name + ' · ' + item.status;
                const img = box.querySelector('img');
                img.hidden = !item.url;
                img.alt = item.name;
                if (item.url && img.getAttribute('src') !== item.url)
                    img.src = item.url;
                if (!item.url)
                    img.removeAttribute('src');
            }
            for (const prompt of Array.from(root.querySelectorAll('[data-dopi-prompt]'))) {
                const item = byId.get(prompt.dataset.dopiPrompt);
                if (item?.editedPrompt !== undefined)
                    prompt.textContent = item.editedPrompt;
            }
        }
    };
    parent.postMessage({ channel, action: 'ready' }, '*', [updates.port2]);
}
viewerClient()`
