import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Container,
  Row,
  Col,
  Card,
  Button,
  Badge,
  Spinner,
  Alert,
  Modal,
  Form,
  Table,
} from 'react-bootstrap';
import integrationService from '../services/integrationService';

const STATUS_VARIANTS = {
  connected: 'success',
  disconnected: 'secondary',
  expired: 'warning',
  error: 'danger',
};

export default function Integrations() {
  const [searchParams] = useSearchParams();
  const [data, setData] = useState({
    googleProviders: [],
    customIntegrations: [],
    pendingApprovals: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [extModalOpen, setExtModalOpen] = useState(false);
  const [extForm, setExtForm] = useState({
    provider: 'custom_api',
    displayName: '',
    baseUrl: '',
    allowedDomains: '',
    authType: 'bearer',
    apiSecret: '',
  });
  const [savingExt, setSavingExt] = useState(false);
  const [approvalTokens, setApprovalTokens] = useState({});

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await integrationService.getDashboard();
      setData(res.data || { googleProviders: [], customIntegrations: [], pendingApprovals: [] });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load integrations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const connected = searchParams.get('connected');
    const oauthErr = searchParams.get('error');
    if (connected) setSuccessMsg(`Successfully connected ${connected}.`);
    if (oauthErr) setError(oauthErr);
    loadDashboard();
  }, []);

  const handleConnectGoogle = async (provider) => {
    setError('');
    try {
      const res = await integrationService.connectGoogle(provider);
      if (res.data?.authUrl) {
        window.location.href = res.data.authUrl;
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Could not initiate Google OAuth.');
    }
  };

  const handleDisconnect = async (idOrProvider) => {
    setError('');
    try {
      await integrationService.disconnect(idOrProvider);
      setSuccessMsg('Integration disconnected.');
      await loadDashboard();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to disconnect integration.');
    }
  };

  const handleRegisterExternal = async (e) => {
    e.preventDefault();
    setSavingExt(true);
    setError('');
    try {
      await integrationService.registerExternal({
        ...extForm,
        allowedDomains: extForm.allowedDomains
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
      });
      setExtModalOpen(false);
      setExtForm({
        provider: 'custom_api',
        displayName: '',
        baseUrl: '',
        allowedDomains: '',
        authType: 'bearer',
        apiSecret: '',
      });
      setSuccessMsg('External integration registered securely.');
      await loadDashboard();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to register external integration.');
    } finally {
      setSavingExt(false);
    }
  };

  const handleApprovalDecision = async (approvalId, decision) => {
    setError('');
    try {
      await integrationService.decideApproval(approvalId, {
        approvalToken: approvalTokens[approvalId] || '',
        decision,
      });
      setSuccessMsg(`Write action ${decision === 'approve' ? 'approved and executed' : 'rejected'}.`);
      await loadDashboard();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to process approval.');
    }
  };

  const allLogs = [
    ...data.googleProviders.flatMap((g) =>
      (g.activityLogs || []).map((l) => ({ ...l, provider: g.displayName }))
    ),
    ...data.customIntegrations.flatMap((c) =>
      (c.activityLogs || []).map((l) => ({ ...l, provider: c.displayName }))
    ),
  ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  return (
    <Container fluid className="py-4">
      <Row className="mb-4 align-items-center">
        <Col>
          <h2 className="mb-1 fw-bold">External Application Integrations</h2>
          <p className="text-muted mb-0">
            Connect Google Workspace (OAuth 2.0 + PKCE), configure allowlisted External APIs &amp; HMAC Webhooks, and authorize write operations.
          </p>
        </Col>
        <Col xs="auto">
          <Button variant="primary" onClick={() => setExtModalOpen(true)}>
            + Add External API / Webhook
          </Button>
        </Col>
      </Row>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')}>{error}</Alert>}
      {successMsg && <Alert variant="success" dismissible onClose={() => setSuccessMsg('')}>{successMsg}</Alert>}

      {loading ? (
        <div className="text-center py-5"><Spinner animation="border" /></div>
      ) : (
        <>
          {/* Google Workspace OAuth Providers */}
          <h5 className="mb-3">Google Workspace Integrations</h5>
          <Row className="g-3 mb-4">
            {data.googleProviders.map((g) => (
              <Col md={6} lg={3} key={g.provider}>
                <Card className="h-100 shadow-sm">
                  <Card.Body className="d-flex flex-column">
                    <div className="d-flex justify-content-between align-items-start mb-2">
                      <Card.Title className="h5 mb-0">{g.displayName}</Card.Title>
                      <Badge
                        bg={STATUS_VARIANTS[g.status] || 'secondary'}
                        text={g.status === 'expired' ? 'dark' : undefined}
                      >
                        {g.status}
                      </Badge>
                    </div>
                    {g.accountEmail && (
                      <small className="text-muted mb-2">Account: {g.accountEmail}</small>
                    )}
                    {!g.oauthConfigured && (
                      <small className="text-warning mb-2">
                        OAuth client not configured in server/.env
                      </small>
                    )}
                    {g.lastError && (
                      <small className="text-danger mb-2">{g.lastError}</small>
                    )}
                    <div className="mb-3">
                      <small className="fw-semibold d-block mb-1">Minimum Scopes</small>
                      <div className="d-flex flex-wrap gap-1">
                        {(g.requiredScopes || []).map((s) => (
                          <Badge key={s} bg="secondary" style={{ fontSize: '0.68rem' }}>
                            {s.split('/').pop()}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="mt-auto d-flex gap-2">
                      {g.status === 'connected' ? (
                        <Button
                          size="sm"
                          variant="outline-danger"
                          onClick={() => handleDisconnect(g.provider)}
                        >
                          Disconnect
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => handleConnectGoogle(g.provider)}
                        >
                          {g.status === 'expired' ? 'Reconnect' : 'Connect OAuth'}
                        </Button>
                      )}
                    </div>
                  </Card.Body>
                </Card>
              </Col>
            ))}
          </Row>

          {/* Pending Write Approvals */}
          {data.pendingApprovals.length > 0 && (
            <Card className="mb-4 border-warning shadow-sm">
              <Card.Header className="bg-warning bg-opacity-25">
                <strong>Pending Write Operation Approvals ({data.pendingApprovals.length})</strong>
              </Card.Header>
              <Card.Body className="d-flex flex-column gap-2">
                {data.pendingApprovals.map((ap) => (
                  <Card key={ap._id} className="border p-3">
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <span>
                        <strong>{ap.provider}</strong> — <code>{ap.action}</code>
                      </span>
                      <small className="text-muted">
                        Expires: {new Date(ap.expiresAt).toLocaleTimeString()}
                      </small>
                    </div>
                    <div className="d-flex gap-2">
                      <Form.Control
                        size="sm"
                        placeholder="Paste one-time approval token..."
                        value={approvalTokens[ap._id] || ''}
                        onChange={(e) =>
                          setApprovalTokens({ ...approvalTokens, [ap._id]: e.target.value })
                        }
                      />
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => handleApprovalDecision(ap._id, 'approve')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-danger"
                        onClick={() => handleApprovalDecision(ap._id, 'reject')}
                      >
                        Reject
                      </Button>
                    </div>
                  </Card>
                ))}
              </Card.Body>
            </Card>
          )}

          {/* Custom External APIs & Webhooks */}
          <h5 className="mb-3">External APIs &amp; Webhooks ({data.customIntegrations.length})</h5>
          <Row className="g-3 mb-4">
            {data.customIntegrations.length === 0 ? (
              <Col>
                <Card className="p-3 text-muted small">
                  No custom External APIs or Webhooks configured yet.
                </Card>
              </Col>
            ) : (
              data.customIntegrations.map((c) => (
                <Col md={6} key={c._id}>
                  <Card className="shadow-sm">
                    <Card.Body className="d-flex justify-content-between align-items-center">
                      <div>
                        <h6 className="mb-1">
                          {c.displayName} <Badge bg="info">{c.provider}</Badge>
                        </h6>
                        <small className="text-muted d-block">
                          {c.baseUrl || `Auth: ${c.authType}`}
                          {c.allowedDomains?.length > 0 && ` | Domains: ${c.allowedDomains.join(', ')}`}
                        </small>
                      </div>
                      <Button
                        size="sm"
                        variant="outline-danger"
                        onClick={() => handleDisconnect(c._id)}
                      >
                        Disconnect
                      </Button>
                    </Card.Body>
                  </Card>
                </Col>
              ))
            )}
          </Row>

          {/* Activity History */}
          <Card className="shadow-sm">
            <Card.Header className="py-3"><h5 className="mb-0">Integration Activity History</h5></Card.Header>
            <Card.Body className="p-0">
              {allLogs.length === 0 ? (
                <div className="p-4 text-muted text-center">No integration activity recorded yet.</div>
              ) : (
                <Table hover className="mb-0 align-middle">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Action</th>
                      <th>Status</th>
                      <th>Summary</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allLogs.slice(0, 20).map((l, idx) => (
                      <tr key={idx}>
                        <td className="fw-semibold">{l.provider}</td>
                        <td><code>{l.action}</code></td>
                        <td>
                          <Badge bg={l.status === 'success' ? 'success' : l.status === 'pending_approval' ? 'warning' : 'danger'}>
                            {l.status}
                          </Badge>
                        </td>
                        <td>{l.summary}</td>
                        <td><small className="text-muted">{new Date(l.timestamp).toLocaleString()}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card.Body>
          </Card>
        </>
      )}

      {/* Add External API / Webhook Modal */}
      <Modal show={extModalOpen} onHide={() => setExtModalOpen(false)}>
        <Modal.Header closeButton>
          <Modal.Title>Register External API / Webhook</Modal.Title>
        </Modal.Header>
        <Form onSubmit={handleRegisterExternal}>
          <Modal.Body className="d-flex flex-column gap-3">
            <Form.Select
              value={extForm.provider}
              onChange={(e) => setExtForm({ ...extForm, provider: e.target.value })}
            >
              <option value="custom_api">Controlled External API</option>
              <option value="webhook">HMAC-Verified Webhook</option>
            </Form.Select>
            <Form.Control
              required
              placeholder="Display Name (e.g. Stripe Events)"
              value={extForm.displayName}
              onChange={(e) => setExtForm({ ...extForm, displayName: e.target.value })}
            />
            {extForm.provider === 'custom_api' && (
              <>
                <Form.Control
                  required
                  placeholder="HTTPS Base URL (e.g. https://api.github.com)"
                  value={extForm.baseUrl}
                  onChange={(e) => setExtForm({ ...extForm, baseUrl: e.target.value })}
                />
                <Form.Control
                  placeholder="Allowed domains (comma-separated)"
                  value={extForm.allowedDomains}
                  onChange={(e) => setExtForm({ ...extForm, allowedDomains: e.target.value })}
                />
              </>
            )}
            <Form.Select
              value={extForm.authType}
              onChange={(e) => setExtForm({ ...extForm, authType: e.target.value })}
            >
              <option value="bearer">Bearer Token</option>
              <option value="api_key">API Key (x-api-key)</option>
              <option value="hmac">HMAC-SHA256 Secret</option>
              <option value="none">None</option>
            </Form.Select>
            <Form.Control
              type="password"
              placeholder="Secret / Token (encrypted at rest via AES-256-GCM)"
              value={extForm.apiSecret}
              onChange={(e) => setExtForm({ ...extForm, apiSecret: e.target.value })}
            />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={() => setExtModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={savingExt}>
              {savingExt ? 'Saving...' : 'Register'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>
    </Container>
  );
}
