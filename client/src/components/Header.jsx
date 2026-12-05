import React, { useEffect, useState } from 'react';
import { Dropdown, Badge, Button } from 'react-bootstrap';
import { io } from 'socket.io-client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import notificationService from '../services/notificationService';
import { 
  FiSun, 
  FiMoon, 
  FiBell, 
  FiUser, 
  FiLogOut, 
  FiShield
} from 'react-icons/fi';

const Header = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadNotifications = async () => {
    try {
      const res = await notificationService.getNotifications();
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch {
      // Ignore transient load error in header
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('agentflow_token');
    if (!token) return;
    loadNotifications();

    const socketUrl = (import.meta.env.VITE_API_URL || '').replace('/api/v1', '') || '/';
    const socket = io(socketUrl, { auth: { token }, transports: ['websocket', 'polling'] });
    socket.on('notification_created', (notif) => {
      setNotifications((prev) => [notif, ...prev].slice(0, 30));
      setUnreadCount((c) => c + 1);
    });
    return () => socket.disconnect();
  }, []);

  const handleMarkRead = async (id) => {
    try {
      await notificationService.markAsRead(id);
      setNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {}
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationService.markAllAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {}
  };

  return (
    <header className="app-header bg-body border-bottom px-4 d-flex align-items-center justify-content-between">
      <div className="d-flex align-items-center gap-3">
        <div className="d-flex align-items-center gap-2">
          <span className="status-dot status-dot-active"></span>
          <span className="small text-secondary fw-medium">Core Agent System: Operational</span>
        </div>
      </div>

      <div className="d-flex align-items-center gap-3">
        {/* Theme Toggle Button */}
        <Button 
          variant="outline-secondary" 
          size="sm" 
          className="rounded-circle p-2 d-flex align-items-center justify-content-center"
          onClick={toggleTheme}
          title={`Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`}
        >
          {theme === 'light' ? <FiMoon size={16} /> : <FiSun size={16} />}
        </Button>

        {/* Notifications Dropdown */}
        <Dropdown align="end">
          <Dropdown.Toggle
            variant="link"
            id="notifications-dropdown"
            className="position-relative p-2 text-secondary border-0 text-decoration-none"
          >
            <FiBell size={18} />
            {unreadCount > 0 && (
              <Badge
                bg="danger"
                pill
                className="position-absolute top-0 end-0 translate-middle-y"
                style={{ fontSize: '0.65rem' }}
              >
                {unreadCount}
              </Badge>
            )}
          </Dropdown.Toggle>
          <Dropdown.Menu className="shadow-sm border mt-2" style={{ width: '320px', maxHeight: '360px', overflowY: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom">
              <strong className="small">Notifications ({unreadCount} unread)</strong>
              {unreadCount > 0 && (
                <Button variant="link" size="sm" className="p-0 text-decoration-none" onClick={handleMarkAllRead}>
                  Mark all read
                </Button>
              )}
            </div>
            {notifications.length === 0 ? (
              <div className="px-3 py-3 text-muted small text-center">No notifications yet</div>
            ) : (
              notifications.slice(0, 10).map((n) => (
                <Dropdown.Item
                  key={n._id}
                  onClick={() => !n.isRead && handleMarkRead(n._id)}
                  className={`py-2 border-bottom text-wrap ${!n.isRead ? 'fw-semibold bg-primary bg-opacity-10' : ''}`}
                >
                  <div className="small">{n.title}</div>
                  <div className="text-muted" style={{ fontSize: '0.75rem' }}>{n.message}</div>
                </Dropdown.Item>
              ))
            )}
          </Dropdown.Menu>
        </Dropdown>

        {/* User Profile Dropdown */}
        <Dropdown align="end">
          <Dropdown.Toggle 
            variant="light" 
            id="user-dropdown" 
            className="d-flex align-items-center gap-2 border-0 bg-transparent p-1"
          >
            <div 
              className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center fw-bold"
              style={{ width: '34px', height: '34px', fontSize: '0.9rem' }}
            >
              {user?.name ? user.name.charAt(0).toUpperCase() : 'U'}
            </div>
            <div className="text-start d-none d-md-block">
              <div className="fw-semibold small lh-1 text-body">{user?.name || 'Agent User'}</div>
              <div className="text-secondary" style={{ fontSize: '0.75rem' }}>{user?.email || 'user@agentflow.ai'}</div>
            </div>
          </Dropdown.Toggle>

          <Dropdown.Menu className="shadow-sm border mt-2">
            <Dropdown.Header className="small text-uppercase fw-bold text-muted">
              Role: <span className="text-primary">{user?.role || 'User'}</span>
            </Dropdown.Header>
            <Dropdown.Item className="d-flex align-items-center gap-2 py-2">
              <FiUser size={15} /> Profile & Settings
            </Dropdown.Item>
            <Dropdown.Item className="d-flex align-items-center gap-2 py-2">
              <FiShield size={15} /> API Keys & Security
            </Dropdown.Item>
            <Dropdown.Divider />
            <Dropdown.Item 
              onClick={logout} 
              className="d-flex align-items-center gap-2 py-2 text-danger"
            >
              <FiLogOut size={15} /> Sign Out
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown>
      </div>
    </header>
  );
};

export default Header;
