import { AppHeader } from './components/AppHeader';
import { ContentPanel } from './components/ContentPanel';
import { IndexPanel } from './components/IndexPanel';
import { PlanPanel } from './components/PlanPanel';
import { PressPreview } from './components/PressPreview';
import { ProofPanel } from './components/ProofPanel';
import { ProjectProvider } from './state/ProjectContext';

/** 应用主体布局（不含 Provider 与启动遮罩，便于测试注入上下文） */
export function AppLayout() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="app-main">
        <div className="app-col app-col--left">
          <ContentPanel />
          <PlanPanel />
        </div>
        <div className="app-col app-col--right">
          <ProofPanel />
          <PressPreview />
        </div>
      </main>
      {/* 索引位于正文之后：单独成区段，正文编号从 1 且不因索引增减而改变 */}
      <section className="app-index-region" aria-label="正文之后的索引">
        <IndexPanel />
      </section>
      <footer className="app-footer">
        装订规则：每帖 8 或 12 页；每 4 个逻辑页一张双面纸；不足部分在整本正文末尾补空白。
        正面左右 P-2k / 1+2k，背面左右 2+2k / P-1-2k（k 从 0 起）。
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ProjectProvider>
      <AppLayout />
    </ProjectProvider>
  );
}
