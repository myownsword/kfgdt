import { createSignal, createEffect, on } from 'solid-js';
import { setCurrentUser, getCurrentUser, type UserRole } from './api';
import GuestPage from './pages/GuestPage';
import AgentPage from './pages/AgentPage';
import SupervisorPage from './pages/SupervisorPage';

type Page = 'guest' | 'agent' | 'supervisor';

const ROLE_PRESETS: Record<Exclude<UserRole, 'guest'>, { id: string; name: string; role: UserRole }[]> = {
  agent: [
    { id: 'agent-1', name: '张三', role: 'agent' },
    { id: 'agent-2', name: '李四', role: 'agent' },
    { id: 'agent-3', name: '王五', role: 'agent' },
  ],
  supervisor: [
    { id: 'super-1', name: '赵主管', role: 'supervisor' },
  ],
};

export default function App() {
  const [page, setPage] = createSignal<Page>('guest');
  const [role, setRole] = createSignal<UserRole>('guest');
  const [agentIndex, setAgentIndex] = createSignal(0);

  createEffect(on(role, (r) => {
    if (r === 'guest') {
      setCurrentUser({ id: 'guest', name: '访客', role: 'guest' });
    } else if (r === 'supervisor') {
      const u = ROLE_PRESETS.supervisor[0];
      setCurrentUser(u);
    } else {
      const u = ROLE_PRESETS.agent[agentIndex()];
      setCurrentUser(u);
    }
  }));

  createEffect(on(agentIndex, (idx) => {
    if (role() === 'agent') {
      const u = ROLE_PRESETS.agent[idx];
      setCurrentUser(u);
    }
  }));

  const user = () => getCurrentUser();

  return (
    <div>
      <div class="header">
        <div class="container">
          <h1>🎫 轻量客服工单台</h1>
          <div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-end;">
            <div class="nav">
              <button classList={{ active: page() === 'guest' }} onClick={() => { setPage('guest'); setRole('guest'); }}>访客端</button>
              <button classList={{ active: page() === 'agent' }} onClick={() => { setPage('agent'); setRole('agent'); }}>客服工作台</button>
              <button classList={{ active: page() === 'supervisor' }} onClick={() => { setPage('supervisor'); setRole('supervisor'); }}>主管统计</button>
            </div>
            <div style="display: flex; gap: 12px; align-items: center;">
              {page() === 'agent' && (
                <div class="role-switch">
                  {ROLE_PRESETS.agent.map((u, i) => (
                    <button
                      classList={{ active: agentIndex() === i }}
                      onClick={() => setAgentIndex(i)}
                    >
                      {u.name}
                    </button>
                  ))}
                </div>
              )}
              <span style="font-size: 13px; opacity: 0.9;">
                当前用户: <b>{user().name}</b> ({user().role === 'guest' ? '访客' : user().role === 'agent' ? '客服' : '主管'})
              </span>
            </div>
          </div>
        </div>
      </div>
      <div class="container">
        {page() === 'guest' && <GuestPage />}
        {page() === 'agent' && <AgentPage />}
        {page() === 'supervisor' && <SupervisorPage />}
      </div>
    </div>
  );
}
