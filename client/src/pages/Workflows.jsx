import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Container,
  Row,
  Col,
  Card,
  Button,
  Form,
  Badge,
  Spinner,
  Alert,
  Modal,
} from 'react-bootstrap';
import { io } from 'socket.io-client';
import workflowService from '../services/workflowService';

const AGENTS = [
  'IT Support Agent',
  'Email Agent',
  'Document Agent',
  'Business Agent',
  'Career Agent',
];

export default function Workflows() {
  const [templates, setTemplates] = useState([]);
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const createEmptyStep = () => ({
    stepNumber: 1,
    name: 'Step 1',
    agent: 'IT Support Agent',
    action: '',
    description: '',
    dependsOn: [],
    requiresApproval: false,
    retryPolicy: { maxRetries: 2, backoffSeconds: 2 },
    condition: { enabled: false, field: 'env', operator: 'equals', value: 'prod' },
  });

  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('general');
  const [steps, setSteps] = useState([createEmptyStep()]);

  const resetBuilder = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setCategory('general');
    setSteps([createEmptyStep()]);
    setError('');
    setSuccessMsg('');
  };

  const [saving, setSaving] = useState(false);
  const [executingId, setExecutingId] = useState('');
  const [lastExecution, setLastExecution] = useState(null);
  const [historyModal, setHistoryModal] = useState({ open: false, workflowName: '', runs: [] });

  const loadAll = async () => {
    setLoading(true);
    try {
      const [tplRes, wfRes] = await Promise.all([
        workflowService.getTemplates(),
        workflowService.getWorkflows(),
      ]);
      setTemplates(tplRes.data || []);
      setWorkflows(wfRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load workflows.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const token = localStorage.getItem('agentflow_token');
    if (!token) return;
    const socketUrl = (import.meta.env.VITE_API_URL || '').replace('/api/v1', '') || '/';
    const socket = io(socketUrl, { auth: { token }, transports: ['websocket', 'polling'] });
    socket.on('workflow_updated', () => loadAll());
    return () => socket.disconnect();
  }, []);

  const applyTemplate = (tpl) => {
    setEditingId(null);
    setName(tpl.name);
    setDescription(tpl.description);
    setCategory(tpl.category || 'general');
    setSteps(
      tpl.steps.map((s) => ({
        ...s,
        condition: s.condition || { enabled: false, field: 'env', operator: 'equals', value: 'prod' },
        retryPolicy: s.retryPolicy || { maxRetries: 2, backoffSeconds: 2 },
      }))
    );
  };

  const loadIntoBuilder = (wf) => {
    setEditingId(wf._id);
    setName(wf.name);
    setDescription(wf.description || '');
    setCategory(wf.category || 'general');
    setSteps(
      wf.steps.map((s) => ({
        ...s,
        condition: s.condition || { enabled: false, field: 'env', operator: 'equals', value: 'prod' },
        retryPolicy: s.retryPolicy || { maxRetries: 2, backoffSeconds: 2 },
      }))
    );
  };

  const addStep = () => {
    const nextNum = steps.length > 0 ? Math.max(...steps.map((s) => s.stepNumber)) + 1 : 1;
    setSteps([
      ...steps,
      {
        stepNumber: nextNum,
        name: `Step ${nextNum}`,
        agent: 'IT Support Agent',
        action: '',
        description: '',
        dependsOn: nextNum > 1 ? [nextNum - 1] : [],
        requiresApproval: false,
        retryPolicy: { maxRetries: 2, backoffSeconds: 2 },
        condition: { enabled: false, field: 'env', operator: 'equals', value: 'prod' },
      },
    ]);
  };

  const updateStep = (idx, patch) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const removeStep = (idx) => {
    if (steps.length <= 1) return;
    const removedNum = steps[idx].stepNumber;
    setSteps((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((s) => ({
          ...s,
          dependsOn: (s.dependsOn || []).filter((d) => d !== removedNum),
        }))
    );
  };

  const validateBuilder = () => {
    if (!name.trim()) return 'Workflow name is required.';
    if (steps.length === 0) return 'At least one step is required.';
    for (const s of steps) {
      if (!s.action.trim()) return `Step ${s.stepNumber} requires an action.`;
      if ((s.dependsOn || []).includes(s.stepNumber)) {
        return `Step ${s.stepNumber} cannot depend on itself.`;
      }
    }
    return '';
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const validationErr = validateBuilder();
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      const payload = { name: name.trim(), description: description.trim(), category, steps };
      if (editingId) {
        await workflowService.updateWorkflow(editingId, payload);
        setSuccessMsg('Workflow updated.');
      } else {
        const res = await workflowService.createWorkflow(payload);
        setEditingId(res.data._id);
        setSuccessMsg('Workflow saved.');
      }
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save workflow.');
    } finally {
      setSaving(false);
    }
  };

  const handleExecute = async (wfId) => {
    setExecutingId(wfId);
    setError('');
    setSuccessMsg('');
    try {
      const res = await workflowService.executeWorkflow(wfId);
      setLastExecution(res.data.execution);
      setSuccessMsg(`Workflow executed: status is "${res.data.execution.status}".`);
      await loadAll();
    } catch (err) {
      setError(err.response?.data?.message || 'Workflow execution failed.');
    } finally {
      setExecutingId('');
    }
  };

  const handleViewHistory = async (wf) => {
    try {
      const res = await workflowService.getHistory(wf._id);
      setHistoryModal({ open: true, workflowName: wf.name, runs: res.data || [] });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load workflow history.');
    }
  };

  return (
    <Container fluid className="py-4">
      <Row className="mb-4">
        <Col>
          <h2 className="mb-1 fw-bold">Visual Workflow Builder &amp; Automation</h2>
          <p className="text-muted mb-0">
            Design multi-agent DAG workflows with dependencies, conditional branching, retry policies, and manual approval gates.
          </p>
        </Col>
      </Row>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')}>{error}</Alert>}
      {successMsg && <Alert variant="success" dismissible onClose={() => setSuccessMsg('')}>{successMsg}</Alert>}

      {/* Templates */}
      <Card className="mb-4 shadow-sm">
        <Card.Header className="py-2"><strong>Workflow Templates</strong></Card.Header>
        <Card.Body className="d-flex flex-wrap gap-2">
          {templates.map((tpl) => (
            <Button key={tpl.templateKey} size="sm" variant="outline-primary" onClick={() => applyTemplate(tpl)}>
              Use: {tpl.name}
            </Button>
          ))}
        </Card.Body>
      </Card>

      {/* Builder */}
      <Card className="mb-4 shadow-sm">
        <Card.Header className="d-flex justify-content-between align-items-center py-3">
          <h5 className="mb-0">{editingId ? 'Edit Workflow' : 'New Workflow'}</h5>
          <div className="d-flex gap-2">
            <Button size="sm" variant="outline-danger" onClick={resetBuilder}>New / Reset</Button>
            <Button size="sm" variant="outline-secondary" onClick={addStep}>+ Add Step Card</Button>
          </div>
        </Card.Header>
        <Card.Body>
          <Form onSubmit={handleSave}>
            <Row className="g-3 mb-3">
              <Col md={5}>
                <Form.Control
                  placeholder="Workflow Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </Col>
              <Col md={4}>
                <Form.Control
                  placeholder="Description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Col>
              <Col md={3}>
                <Form.Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="general">General</option>
                  <option value="it_support">IT Support</option>
                  <option value="email_task">Email Task</option>
                  <option value="document_intelligence">Document Intelligence</option>
                  <option value="business_ops">Business Ops</option>
                  <option value="career">Career</option>
                </Form.Select>
              </Col>
            </Row>

            <Row className="g-3 mb-3">
              {steps.map((s, idx) => (
                <Col md={6} key={s.stepNumber}>
                  <Card className="border h-100">
                    <Card.Header className="d-flex justify-content-between align-items-center py-2">
                      <strong>Step #{s.stepNumber}</strong>
                      {steps.length > 1 && (
                        <Button size="sm" variant="outline-danger" onClick={() => removeStep(idx)}>
                          Remove
                        </Button>
                      )}
                    </Card.Header>
                    <Card.Body className="d-flex flex-column gap-2">
                      <Form.Control
                        size="sm"
                        placeholder="Step Name"
                        value={s.name}
                        onChange={(e) => updateStep(idx, { name: e.target.value })}
                      />
                      <Form.Select
                        size="sm"
                        value={s.agent}
                        onChange={(e) => updateStep(idx, { agent: e.target.value })}
                      >
                        {AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
                      </Form.Select>
                      <Form.Control
                        size="sm"
                        placeholder="Action instruction (required)"
                        value={s.action}
                        onChange={(e) => updateStep(idx, { action: e.target.value })}
                      />
                      <div className="d-flex flex-wrap gap-2 align-items-center small">
                        <span className="text-muted">Depends on:</span>
                        {steps
                          .filter((other) => other.stepNumber !== s.stepNumber)
                          .map((other) => (
                            <Form.Check
                              key={other.stepNumber}
                              inline
                              type="checkbox"
                              label={`#${other.stepNumber}`}
                              checked={(s.dependsOn || []).includes(other.stepNumber)}
                              onChange={() => {
                                const cur = s.dependsOn || [];
                                const next = cur.includes(other.stepNumber)
                                  ? cur.filter((d) => d !== other.stepNumber)
                                  : [...cur, other.stepNumber];
                                updateStep(idx, { dependsOn: next });
                              }}
                            />
                          ))}
                      </div>
                      <Form.Check
                        type="switch"
                        id={`approval-${s.stepNumber}`}
                        label="Require Human Approval"
                        checked={Boolean(s.requiresApproval)}
                        onChange={(e) => updateStep(idx, { requiresApproval: e.target.checked })}
                      />
                      <Form.Check
                        type="switch"
                        id={`cond-${s.stepNumber}`}
                        label="Conditional Execution"
                        checked={Boolean(s.condition?.enabled)}
                        onChange={(e) =>
                          updateStep(idx, {
                            condition: { ...(s.condition || {}), enabled: e.target.checked },
                          })
                        }
                      />
                    </Card.Body>
                  </Card>
                </Col>
              ))}
            </Row>

            <div className="d-flex gap-2">
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : editingId ? 'Update Workflow' : 'Save Workflow'}
              </Button>
              {editingId && (
                <Button
                  variant="success"
                  disabled={executingId === editingId}
                  onClick={() => handleExecute(editingId)}
                >
                  {executingId === editingId ? 'Executing...' : 'Execute Workflow'}
                </Button>
              )}
            </div>
          </Form>
        </Card.Body>
      </Card>

      {lastExecution && (
        <Alert variant="info" className="d-flex justify-content-between align-items-center">
          <span>
            Latest Workflow Execution: <strong>{lastExecution.status}</strong> (ID: {lastExecution._id})
          </span>
          <Link to={`/executions/${lastExecution._id}`} className="btn btn-sm btn-primary">
            Open Execution Monitor
          </Link>
        </Alert>
      )}

      {/* Saved Workflows */}
      <Card className="shadow-sm">
        <Card.Header className="py-3"><h5 className="mb-0">Saved Workflows ({workflows.length})</h5></Card.Header>
        <Card.Body>
          {loading ? (
            <Spinner animation="border" />
          ) : workflows.length === 0 ? (
            <p className="text-muted mb-0">No saved workflows yet. Apply a template or build one above.</p>
          ) : (
            <Row className="g-3">
              {workflows.map((wf) => (
                <Col md={6} key={wf._id}>
                  <Card className="border">
                    <Card.Body>
                      <div className="d-flex justify-content-between align-items-start mb-2">
                        <div>
                          <h6 className="mb-0">{wf.name}</h6>
                          <small className="text-muted">{wf.steps?.length || 0} step(s) | Runs: {wf.runCount}</small>
                        </div>
                        <Badge bg="secondary">{wf.category}</Badge>
                      </div>
                      <div className="d-flex flex-wrap gap-2 mt-3">
                        <Button
                          size="sm"
                          variant="success"
                          disabled={executingId === wf._id}
                          onClick={() => handleExecute(wf._id)}
                        >
                          {executingId === wf._id ? 'Running...' : 'Execute'}
                        </Button>
                        <Button size="sm" variant="outline-primary" onClick={() => loadIntoBuilder(wf)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="outline-info" onClick={() => handleViewHistory(wf)}>
                          History
                        </Button>
                        <Button
                          size="sm"
                          variant="outline-danger"
                          onClick={async () => {
                            await workflowService.deleteWorkflow(wf._id);
                            loadAll();
                          }}
                        >
                          Delete
                        </Button>
                      </div>
                    </Card.Body>
                  </Card>
                </Col>
              ))}
            </Row>
          )}
        </Card.Body>
      </Card>

      <Modal show={historyModal.open} onHide={() => setHistoryModal({ open: false, workflowName: '', runs: [] })} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>Execution History — {historyModal.workflowName}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {historyModal.runs.length === 0 ? (
            <p className="text-muted">No executions recorded yet.</p>
          ) : (
            <div className="d-flex flex-column gap-2">
              {historyModal.runs.map((r) => (
                <Card key={r._id} className="border p-2 d-flex flex-row justify-content-between align-items-center">
                  <div>
                    <Badge bg={r.status === 'completed' ? 'success' : r.status === 'waiting_approval' ? 'warning' : 'danger'}>
                      {r.status}
                    </Badge>{' '}
                    <small className="text-muted">{new Date(r.createdAt).toLocaleString()}</small>
                  </div>
                  <Link to={`/executions/${r._id}`} className="btn btn-sm btn-outline-primary">
                    View Details
                  </Link>
                </Card>
              ))}
            </div>
          )}
        </Modal.Body>
      </Modal>
    </Container>
  );
}
