import React from 'react';
import { NavLink } from 'react-router-dom';
import { 
  FiGrid, 
  FiZap, 
  FiUsers, 
  FiGitPullRequest, 
  FiClock, 
  FiFileText, 
  FiCheckSquare, 
  FiShare2, 
  FiBarChart2, 
  FiSettings,
  FiCpu
} from 'react-icons/fi';

const navItems = [
  { name: 'Dashboard', path: '/dashboard', icon: FiGrid },
  { name: 'AI Problem Solver', path: '/solve', icon: FiZap, badge: 'AI' },
  { name: 'Agent Directory', path: '/agents', icon: FiUsers },
  { name: 'Visual Workflows', path: '/workflows', icon: FiGitPullRequest },
  { name: 'Execution History', path: '/executions', icon: FiClock },
  { name: 'Doc Intelligence', path: '/documents', icon: FiFileText },
  { name: 'Task Manager', path: '/tasks', icon: FiCheckSquare },
  { name: 'Integrations', path: '/integrations', icon: FiShare2 },
  { name: 'Analytics', path: '/analytics', icon: FiBarChart2 },
  { name: 'Settings', path: '/settings', icon: FiSettings },
];

const Sidebar = () => {
  return (
    <aside className="app-sidebar bg-body d-flex flex-column p-3">
      {/* Brand Header */}
      <div className="d-flex align-items-center gap-2 px-2 py-3 mb-3 border-bottom">
        <div 
          className="rounded-3 text-white d-flex align-items-center justify-content-center"
          style={{ width: '38px', height: '38px', background: 'var(--primary-gradient)' }}
        >
          <FiCpu size={22} />
        </div>
        <div>
          <h5 className="mb-0 fw-bold tracking-tight">Agentflow <span className="text-primary">AI</span></h5>
          <span className="text-muted" style={{ fontSize: '0.72rem', letterSpacing: '0.04em' }}>AUTONOMOUS RESOLUTION</span>
        </div>
      </div>

      {/* Nav List */}
      <div className="flex-grow-1 overflow-auto">
        <div className="text-uppercase text-secondary fw-bold px-2 mb-2" style={{ fontSize: '0.68rem', letterSpacing: '0.08em' }}>
          Console Modules
        </div>
        <nav className="nav flex-column">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) => `nav-pill-custom ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} />
                <span className="flex-grow-1">{item.name}</span>
                {item.badge && (
                  <span className="badge bg-primary bg-opacity-25 text-primary border border-primary border-opacity-25 rounded-pill px-2 py-1" style={{ fontSize: '0.65rem' }}>
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* System Status Footer */}
      <div className="pt-3 border-top mt-auto">
        <div className="p-2 rounded-3 bg-body-tertiary border">
          <div className="d-flex align-items-center justify-content-between mb-1">
            <span className="small fw-semibold">LangGraph Status</span>
            <span className="badge bg-success-subtle text-success">Active</span>
          </div>
          <div className="text-secondary" style={{ fontSize: '0.75rem' }}>
            5 Specialists Loaded
          </div>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
