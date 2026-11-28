import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AppLayout } from './App';
import { createProject } from './db/project';
import { projectReducer } from './state/reducer';
import { ProjectContext, type ProjectContextValue } from './state/ProjectContext';

/** 用真实 reducer 构造一个已就绪的上下文，绕过 IndexedDB 启动遮罩 */
function harness(children: ReactNode) {
  const state = projectReducer(
    { doc: createProject('冒烟订单'), confirmError: null },
    { type: 'load', doc: createProject('冒烟订单') },
  );
  const value: ProjectContextValue = {
    doc: state.doc,
    confirmError: null,
    isSaving: false,
    recoveryNotice: null,
    dispatch: () => undefined,
    newProject: async () => undefined,
    openProject: async () => undefined,
    importProject: async () => undefined,
    removeProject: async () => undefined,
    downloadExport: () => undefined,
    saveProofFile: async () => ({
      id: 'x',
      projectId: state.doc.id,
      projectName: state.doc.name,
      createdAt: 0,
      fingerprint: 'x',
      payload: { format: 'imposition-workbench-json', schemaVersion: 1, exportedAt: 0, project: state.doc },
    }),
    dismissRecovery: () => undefined,
  };
  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

describe('应用组件树冒烟渲染', () => {
  it('首屏完整渲染：四大面板、索引区、18 页卡片与页位公式说明', () => {
    const html = renderToString(harness(<AppLayout />));
    expect(html).toContain('本地拼版工作台');
    expect(html).toContain('正文与顺序');
    expect(html).toContain('订单与自动排帖');
    expect(html).toContain('校样确认');
    expect(html).toContain('双面预览');
    // 初始 18 页样页卡片
    expect(html).toContain('样页 1');
    expect(html).toContain('样页 18');
    // 12+8 方案与 21 分钟工时出现在计划面板
    expect(html).toContain('12+8');
    expect(html).toContain('21');
    // 页位公式固定说明
    expect(html).toContain('P-2k');
    expect(html).toContain('2+2k');
    // 背面翻转固定说明
    expect(html).toContain('翻转');
    // 正文之后的索引：词条、锚点与两栏预览都在首屏
    expect(html).toContain('术语索引');
    expect(html).toContain('锚点：');
    expect(html).toContain('两栏预览');
    expect(html).toContain('书帖');
    expect(html).toContain('左栏断点');
    // 顺排算例：左右栏行数与留白出现在预览页头
    expect(html).toContain('行，每栏');
  });
});
