import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Container,
  Row,
  Col,
  Card,
  Button,
  Badge,
  Form,
  Spinner,
  Alert,
} from 'react-bootstrap';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import notificationService from '../services/notificationService';
import integrationService from '../services/integrationService';

export default function Settings() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [unreadCount, setUnreadCount] = useState(0);
  const [connectedCount, setConnectedCount] = useState(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const loadAccountOverview = async () => {
    setLoading(true);
    setError('');
    try {
      const [notifRes, intRes] = await Promise.all([
        notificationService.getNotifications(),
        integrationService.getDashboard(),
      ]);
      setUnreadCount(notifRes.unreadCount || 0);
      const googleConnected = (intRes.data?.googleProviders || []).filter(
        (g) => g.status === 'connected'
      ).length;
      const customConnected = (intRes.data?.customIntegrations || []).length;
      setConnectedCount(googleConnected + customConnected);
      setPendingApprovalsCount((intRes.data?.pendingApprovals || []).length);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load account overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAccountOverview();
  }, []);

  const handleCheckDeadlines = async () => {
    setError('');
    setStatusMsg('');
    try {
      const res = await notificationService.checkDeadlines();
      setStatusMsg(`Deadline check completed: ${res.createdCount || 0} new overdue alert(s).`);
      await loadAccountOverview();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to check task deadlines.');
    }
  };

  const handleMarkAllRead = async () => {
    setError('');
    setStatusMsg('');
    try {
      await notificationService.markAllAsRead();
      setUnreadCount(0);
      setStatusMsg('All notifications marked as read.');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to mark notifications as read.');
    }
  };

  return (
    <Container fluid className="py-4">
      <Row className="mb-4">
        <Col>
          <h2 className="mb-1 fw-bold">Account &amp; System Settings</h2>
          <p className="text-muted mb-0">
            Manage appearance, inspect authenticated profile &amp; security posture, and jump to notifications or integrations.
          </p>
        </Col>
      </Row>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')}>{error}</Alert>}
      {statusMsg && <Alert variant="success" dismissible onClose={() => setStatusMsg('')}>{statusMsg}</Alert>}

      {loading ? (
        <div className="text-center py-5"><Spinner animation="border" /></div>
      ) : (
        <Row className="g-4">
          {/* Profile Information */}
          <Col md={6}>
            <Card className="h-100 shadow-sm">
              <Card.Header className="py-3"><strong>Profile Information</strong></Card.Header>
              <Card.Body>
                <div className="mb-2">
                  <small className="text-muted d-block">Full Name</small>
                  <span className="fw-semibold">{user?.name || 'Unknown'}</span>
                </div>
                <div className="mb-2">
                  <small className="text-muted d-block">Email Address</small>
                  <span className="fw-semibold">{user?.email || 'Unknown'}</span>
                </div>
                <div className="mb-2">
                  <small className="text-muted d-block">Role</small>
                  <Badge bg="primary" className="text-uppercase">{user?.role || 'user'}</Badge>
                </div>
                <div>
                  <small className="text-muted d-block">User ID</small>
                  <code>{user?.id || user?._id || 'N/A'}</code>
                </div>
              </Card.Body>
            </Card>
          </Col>

          {/* Appearance & Preferences */}
          <Col md={6}>
            <Card className="h-100 shadow-sm">
              <Card.Header className="py-3"><strong>Appearance &amp; Notification Controls</strong></Card.Header>
              <Card.Body className="d-flex flex-column gap-3">
                <div className="d-flex justify-content-between align-items-center">
                  <div>
                    <div className="fw-semibold">Interface Theme</div>
                    <small className="text-muted">Current mode: {theme === 'dark' ? 'Dark' : 'Light'}</small>
                  </div>
                  <Form.Check
                    type="switch"
                    id="settings-theme-switch"
                    label={theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                    checked={theme === 'dark'}
                    onChange={toggleTheme}
                  />
                </div>

                <hr className="my-1" />

                <div>
                  <div className="fw-semibold mb-1">
                    In-App Notifications <Badge bg={unreadCount > 0 ? 'danger' : 'secondary'}>{unreadCount} unread</Badge>
                  </div>
                  <div className="d-flex flex-wrap gap-2 mt-2">
                    <Button size="sm" variant="outline-warning" onClick={handleCheckDeadlines}>
                      Check Task Deadlines
                    </Button>
                    <Button
                      size="sm"
                      variant="outline-secondary"
                      disabled={unreadCount === 0}
                      onClick={handleMarkAllRead}
                    >
                      Mark All Read
                    </Button>
                  </div>
                </div>
              </Card.Body>
            </Card>
          </Col>

          {/* Security Information */}
          <Col md={6}>
            <Card className="h-100 shadow-sm">
              <Card.Header className="py-3"><strong>Security Posture</strong></Card.Header>
              <Card.Body>
                <ul className="small mb-3 ps-3">
                  <li>Session Authentication: <strong>JWT Bearer Token Active</strong></li>
                  <li>Inter-Service Auth: <strong>HMAC-SHA256 Signed Requests</strong></li>
                  <li>Sensitive Actions: <strong>Single-Use Cryptographic Approval Gate</strong></li>
                  <li>External Credentials: <strong>AES-256-GCM Encrypted at Rest</strong></li>
                </ul>
                <Button size="sm" variant="outline-danger" onClick={logout}>
                  Sign Out of Session
                </Button>
              </Card.Body>
            </Card>
          </Col>

          {/* Integrations Navigation */}
          <Col md={6}>
            <Card className="h-100 shadow-sm">
              <Card.Header className="py-3"><strong>Connected Integrations</strong></Card.Header>
              <Card.Body className="d-flex flex-column justify-content-between">
                <div>
                  <p className="small text-muted mb-2">
                    Manage Google Workspace OAuth 2.0 connections, External APIs, and HMAC Webhooks.
                  </p>
                  <div className="d-flex gap-3 mb-3">
                    <div>
                      <small className="text-muted d-block">Connected</small>
                      <strong>{connectedCount}</strong>
                    </div>
                    <div>
                      <small className="text-muted d-block">Pending Approvals</small>
                      <strong>{pendingApprovalsCount}</strong>
                    </div>
                  </div>
                </div>
                <Link to="/integrations" className="btn btn-primary btn-sm align-self-start">
                  Manage Integrations
                </Link>
              </Card.Body>
            </Card>
          </Col>
        </Row>
      )}
    </Container>
  );
}
