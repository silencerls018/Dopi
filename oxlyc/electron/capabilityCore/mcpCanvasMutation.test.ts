import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { readProject } from "../projects/repository";
import { dispatch } from "./dispatcher";
import { createDiskGateway } from "./gateway";
import { createMcpProtocol } from "./mcpProtocol";
import type { CanvasSnapshot } from "./canvasGraph";
import { canvasRevision } from "./canvasRevision";
import type { ProjectGateway } from "./gateway";

type ToolResult = { isError?: boolean; structuredContent: Record<string, unknown>; content: { text: string }[] };

function session(makeGateway: (projectId: string) => ProjectGateway = createDiskGateway) {
  const runTask = vi.fn();
  const protocol = createMcpProtocol({
    send: () => {},
    isAppOpen: () => false,
    invoke: (method, params) => dispatch(method, params, { makeGateway, runTask }),
  });
  let sequence = 0;
  function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      protocol.collectResponse((frame) => {
        const response = frame as { id?: number; result: T; error?: { message: string } };
        if (response.id !== id) return;
        if (response.error) reject(new Error(response.error.message));
        else resolve(response.result);
      });
      protocol.handleIncoming({ jsonrpc: "2.0", id, method, params });
    });
  }
  const call = (name: string, args: Record<string, unknown>) =>
    rpc<ToolResult>("tools/call", { name, arguments: args });
  async function execute(name: string, args: Record<string, unknown>) {
    const result = await call(name, args);
    expect(result.isError, result.content[0].text).not.toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    return result.structuredContent;
  }
  return { rpc, execute, call, runTask };
}

it.each([false, true])(
  "does not mark a lost commit acknowledgement as an unperformed write (conditional=%s)",
  async (conditional) => {
    let doc: CanvasSnapshot = {
      nodes: [{ id: "a", title: "旧标题", kind: "image", position: { x: 0, y: 0 } }],
      edges: [],
    };
    const apply = vi.fn(async (snapshot: CanvasSnapshot) => {
      doc = snapshot;
      throw new Error("画布操作超时");
    });
    const client = session(() => ({ apply, readDoc: async () => doc, confirmPlan: vi.fn(), confirmSpend: vi.fn() }));
    const result = await client.call("oxlyc_edit_canvas", {
      projectId: "p",
      operations: [{ type: "update", nodeId: "a", title: "新标题" }],
      ...(conditional && { ifRevision: canvasRevision(doc) }),
    });
    expect(result).toMatchObject({ isError: true, structuredContent: { performed: "unknown", retryable: false } });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(doc.nodes[0].title).toBe("新标题");
  },
);

it("discovers, previews, commits, checks stale versions and reloads a fresh disk project through MCP", async () => {
  const base = path.resolve(".tmp");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, "mcp-mutation-"));
  vi.stubEnv("OXLYC_SETTINGS_DIR", path.join(root, "settings"));
  vi.stubEnv("OXLYC_PROJECTS_DIR", path.join(root, "projects"));
  try {
    const client = session();
    const catalog = await client.rpc<{ tools: { name: string; inputSchema: unknown }[] }>("tools/list", {});
    for (const name of ["oxlyc_edit_canvas", "oxlyc_delete_nodes"]) {
      expect(catalog.tools.find((tool) => tool.name === name)?.inputSchema).toMatchObject({
        properties: { dryRun: { type: "boolean" }, ifRevision: { type: "string" } },
      });
    }
    const project = await client.execute("oxlyc_create_project", { name: "全新测试项目" });
    const projectId = project.id as string;
    const created = await client.execute("oxlyc_add_nodes", {
      projectId,
      nodes: [
        { title: "初稿", kind: "image" },
        { title: "参考", kind: "image" },
      ],
    });
    const [a, b] = created.ids as string[];
    await client.execute("oxlyc_connect_nodes", { projectId, connections: [{ source: b, target: a }] });
    const context = await client.execute("oxlyc_read_canvas", { projectId, context: { query: "初稿" } });
    const node = (context.nodes as { id: string }[])[0];
    expect(node.id).toBe(a);
    const edit = {
      projectId,
      operations: [
        { type: "update", nodeId: node.id, title: "定稿" },
        { type: "group", nodeIds: [a, b], name: "第一组" },
      ],
      ifRevision: context.revision,
    };
    const baseline = readProject(projectId);
    const preview = await client.execute("oxlyc_edit_canvas", { ...edit, dryRun: true });
    expect(preview).toMatchObject({ performed: false, status: "preview", revision: context.revision });
    const typo = await client.call("oxlyc_delete_nodes", { projectId, nodeIds: [a], dry_run: true });
    expect(typo).toMatchObject({ isError: true, structuredContent: { code: "invalid_arguments", performed: false } });
    expect(readProject(projectId)).toEqual(baseline);
    const saved = await client.execute("oxlyc_edit_canvas", edit);
    expect(saved).toMatchObject({ status: "applied", verification: "matched", performed: true });
    const stale = await client.call("oxlyc_delete_nodes", { projectId, nodeIds: [b], ifRevision: context.revision });
    expect(stale).toMatchObject({ isError: true, structuredContent: { code: "revision_changed", performed: false } });
    const second = session();
    const remove = { projectId, nodeIds: [b], ifRevision: saved.revision };
    const impact = await second.execute("oxlyc_delete_nodes", { ...remove, dryRun: true });
    expect(impact).toMatchObject({
      performed: false,
      impact: {
        nodes: { removed: { ids: [b] } },
        edges: { removed: { count: 1 } },
        groups: { updated: { count: 1 } },
      },
    });
    const removed = await second.execute("oxlyc_delete_nodes", remove);
    expect(removed).toMatchObject({ deleted: [b], verification: "matched", performed: true });
    const final = await client.execute("oxlyc_read_canvas", { projectId, context: {} });
    expect(final).toMatchObject({ revision: removed.revision, nodes: [{ id: a, title: "定稿" }], totalEdges: 0 });
    expect(client.runTask).not.toHaveBeenCalled();
    expect(second.runTask).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20000);
