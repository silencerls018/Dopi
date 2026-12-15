import { c0Control } from '../shared/textCharacters'
import { uiText } from '../i18n/uiText'
import fs from 'node:fs';
import path from 'node:path';
import { validateWorkflowGraph } from './workflowStore';
import type { WorkflowLibrarySource } from './workflowLibrary';

/** Personal templates are shared; node drafts and edits remain project-local. */
export class PersonalWorkflowLibrary {
  readonly directory: string;
  constructor(settingsRoot: string) { this.directory = path.join(settingsRoot, 'comfyui-workflows'); }
  source(): WorkflowLibrarySource {
    fs.mkdirSync(this.directory, { recursive: true });
    return { directory: fs.realpathSync(this.directory), label: uiText('myWorkflows'), personal: true };
  }
  private file(name: string): string {
    if (typeof name !== 'string' || !name || name !== path.basename(name) || /[\\/:]/.test(name) || c0Control.test(name) || !/\.json$/i.test(name)) throw new Error('无效的个人工作流名称');
    const file = path.join(this.directory, name);
    if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('工作流不能是符号链接');
    return file;
  }
  list() {
    this.source();
    return { directory: this.directory, files: fs.readdirSync(this.directory, { withFileTypes: true })
      .filter(item => item.isFile() && /\.json$/i.test(item.name))
      .map(item => ({ name: item.name, size: fs.statSync(this.file(item.name)).size }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true })) };
  }
  read(name: string): Buffer {
    const file = this.file(name);
    if (fs.statSync(file).size > 16 * 1024 * 1024) throw new Error('工作流超过 16 MB');
    return fs.readFileSync(file);
  }
  import(files: string[]): string[] {
    // Validate the whole selection first, so a malformed file cannot silently leave half a batch.
    const selected = files.map(file => {
      if (fs.statSync(file).size > 16 * 1024 * 1024) throw new Error(path.basename(file) + ' 超过 16 MB');
      const bytes = fs.readFileSync(file);
      validateWorkflowGraph(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
      return { name: path.basename(file), bytes };
    });
    this.source();
    return selected.map(({ name, bytes }) => {
      const stem = path.basename(name, path.extname(name));
      for (let index = 1; ; index++) {
        const target = index === 1 ? stem + '.json' : `${stem} (${index}).json`, file = this.file(target);
        try { fs.writeFileSync(file, bytes, { flag: 'wx' }); return target; }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          if (this.read(target).equals(bytes)) return target;
        }
      }
    });
  }
}
