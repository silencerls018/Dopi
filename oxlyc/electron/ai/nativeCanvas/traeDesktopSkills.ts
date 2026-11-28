import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import type { PreparedNativeCanvasSkill } from './skillWorkspace';

export const TRAE_DESKTOP_SKILL_TOOL = 'oxlyc_read_skill_resource';
const MAX_BYTES = 64 * 1024;
const MAX_ENTRIES = 1000;
const textResult = (value: unknown): CanvasMcpResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

function partsFor(value: unknown): string[] {
  if (value === '.') return [];
  if (typeof value !== 'string' || !value || value.length > 512 || /[\\:\0]/.test(value) || value.startsWith('/')) {
    throw new Error('Skill 资源必须使用包内相对路径');
  }
  const parts = value.split('/');
  if (parts.length > 64 || parts.some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Skill 资源路径无效');
  return parts;
}

/** Read the host-prepared copy only. This helper never registers or runs a Skill's scripts. */
export function readSelectedSkillResource(skills: PreparedNativeCanvasSkill[], args: unknown): CanvasMcpResult {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Skill 资源参数必须是对象');
  const input = args as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== 'skillId' && key !== 'relativePath')) throw new Error('Skill 资源参数无效');
  if (skills.length !== 1 || input.skillId !== skills[0].id) throw new Error('只能读取本条消息选中的 Skill');
  const selected = skills[0];
  if (!path.isAbsolute(selected.path) || path.basename(selected.path) !== 'SKILL.md') throw new Error('Skill 工作副本路径无效');
  const root = path.dirname(selected.path);
  const resolvePlain = (parts: string[]) => {
    const rootStat = fs.lstatSync(root);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(fs.realpathSync(root), root)) throw new Error('Skill 资源根目录不能包含链接');
    let target = root;
    for (const part of parts) {
      target = path.join(target, part);
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink() || !samePath(fs.realpathSync(target), target)) throw new Error('Skill 资源不能包含链接或重解析路径');
    }
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('Skill 资源路径越界');
    return target;
  };
  const requested = partsFor(input.relativePath), target = resolvePlain(requested), stat = fs.lstatSync(target);
  if (stat.isDirectory()) {
    const files: Array<{ relativePath: string; bytes: number }> = [];
    let visited = 0;
    const walk = (parts: string[]) => {
      if (parts.length > 64) throw new Error('Skill 资源目录层级过深');
      for (const name of fs.readdirSync(resolvePlain(parts)).sort()) {
        if (++visited > MAX_ENTRIES) throw new Error('Skill 资源文件数量超过限制');
        const child = [...parts, ...partsFor(name)], file = resolvePlain(child), info = fs.lstatSync(file);
        if (info.isDirectory()) walk(child);
        else if (info.isFile() && info.nlink === 1) files.push({ relativePath: child.join('/'), bytes: info.size });
        else throw new Error('Skill 资源不能包含特殊文件或硬链接');
      }
    };
    walk(requested);
    return textResult({ skillId: selected.id, files, maxFileBytes: MAX_BYTES, scriptsExecutable: false });
  }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw new Error('Skill 资源只支持 64 KiB 以内的普通文本文件');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.size > MAX_BYTES || opened.dev !== stat.dev || opened.ino !== stat.ino) {
      throw new Error('Skill 资源在读取前发生变化');
    }
    // Revalidate all ancestors after opening; a swapped junction must not expose another directory.
    resolvePlain(requested);
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = fs.readSync(fd, buffer, length, buffer.length - length, length);
      if (!read) break;
      length += read;
    }
    if (length > MAX_BYTES) throw new Error('Skill 资源超过 64 KiB');
    let content: string;
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)); }
    catch { throw new Error('Skill 资源不是 UTF-8 文本，不能读取二进制附件'); }
    if (buffer.subarray(0, length).some(value => (value < 32 && value !== 9 && value !== 10 && value !== 13) || value === 127)) {
      throw new Error('Skill 资源含二进制内容');
    }
    return textResult({ skillId: selected.id, relativePath: requested.join('/'), content, bytes: length, scriptsExecutable: false });
  } finally { fs.closeSync(fd); }
}

export function withTraeDesktopSkills(client: CanvasMcpClient, skills: PreparedNativeCanvasSkill[], signal: AbortSignal): CanvasMcpClient {
  if (skills.length > 1) throw new Error('每条消息只能选择一个 Skill');
  const selected = skills.map(skill => ({ ...skill }));
  const tool: CanvasMcpTool = {
    name: TRAE_DESKTOP_SKILL_TOOL,
    description: '只读本条消息所选 Skill 的 UTF-8 文本资料，每个文件最多 64 KiB。relativePath="." 列出包内文件；其他值为包内相对路径。可阅读脚本正文，但不能执行脚本、访问包外文件或读取二进制附件。',
    inputSchema: { type: 'object', properties: {
      skillId: { type: 'string', enum: selected.map(skill => skill.id) }, relativePath: { type: 'string' },
    }, required: ['skillId', 'relativePath'], additionalProperties: false },
  };
  return {
    async listTools() {
      signal.throwIfAborted();
      const tools = await client.listTools();
      signal.throwIfAborted();
      if (tools.some(value => value.name === TRAE_DESKTOP_SKILL_TOOL)) throw new Error('Skill 只读工具名称冲突');
      return selected.length ? [...tools, tool] : tools;
    },
    async callTool(name, args) {
      signal.throwIfAborted();
      const result = name === TRAE_DESKTOP_SKILL_TOOL ? readSelectedSkillResource(selected, args) : await client.callTool(name, args);
      signal.throwIfAborted();
      return result;
    },
  };
}
