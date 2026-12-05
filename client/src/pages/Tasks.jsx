import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Container,
  Row,
  Col,
  Card,
  Button,
  Form,
  Table,
  Badge,
  Modal,
  Spinner,
  Alert,
} from 'react-bootstrap';
import { io } from 'socket.io-client';
import taskService from '../services/taskService';
import notificationService from '../services/notificationService';

const AGENTS = [
  'IT Support Agent',
  'Email Agent',
  'Document Agent',
  'Business Agent',
  'Career Agent',
];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const STATUSES = ['Todo', 'In Progress', 'Waiting for Approval', 'Completed', 'Failed'];

const PRIORITY_VARIANTS = {
  Low: 'secondary',
  Medium: 'info',
  High: 'warning',
  Critical: 'danger',
};

const STATUS_VARIANTS = {
  Todo: 'secondary',
  'In Progress': 'primary',
  'Waiting for Approval': 'warning',
  Completed: 'success',
  Failed: 'danger',
};

const emptyForm = {
  title: '',
  description: '',
  assignedAgent: 'IT Support Agent',
  priority: 'Medium',
  status: 'Todo',
  startDate: '',
  dueDate: '',
  parentTaskId: '',
  dependencies: [],
  attachmentName: '',
  attachmentUrl: '',
};

export default function Tasks() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [order, setOrder] = useState('desc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [detailTask, setDetailTask] = useState(null);
  const [commentText, setCommentText] = useState('');
  const [executingId, setExecutingId] = useState('');

  const fetchTasks = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await taskService.getTasks({
        search,
        status: statusFilter,
        priority: priorityFilter,
        sortBy,
        order,
      });
      setTasks(res.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load tasks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTasks();
  }, [statusFilter, priorityFilter, sortBy, order]);

  useEffect(() => {
    const token = localStorage.getItem('agentflow_token');
    if (!token) return;
    const socketUrl = (import.meta.env.VITE_API_URL || '').replace('/api/v1', '') || '/';
    const socket = io(socketUrl, { auth: { token }, transports: ['websocket', 'polling'] });
    const refresh = () => fetchTasks();
    socket.on('task_created', refresh);
    socket.on('task_updated', refresh);
    socket.on('task_deleted', refresh);
    return () => socket.disconnect();
  }, [statusFilter, priorityFilter, sortBy, order]);

  const openCreateModal = () => {
    setEditingId(null);
    setForm(emptyForm);
    setModalOpen(true);
  };

  const openEditModal = (t) => {
    setEditingId(t._id);
    setForm({
      title: t.title || '',
      description: t.description || '',
      assignedAgent: t.assignedAgent || 'IT Support Agent',
      priority: t.priority || 'Medium',
      status: t.status || 'Todo',
      startDate: t.startDate ? t.startDate.slice(0, 10) : '',
      dueDate: t.dueDate ? t.dueDate.slice(0, 10) : '',
      parentTaskId: t.parentTaskId?._id || t.parentTaskId || '',
      dependencies: (t.dependencies || []).map((d) => String(d._id || d)),
      attachmentName: t.attachments?.[0]?.name || '',
      attachmentUrl: t.attachments?.[0]?.url || '',
    });
    setModalOpen(true);
  };

  const toggleDependency = (depId) => {
    setForm((prev) => ({
      ...prev,
      dependencies: prev.dependencies.includes(depId)
        ? prev.dependencies.filter((id) => id !== depId)
        : [...prev.dependencies, depId],
    }));
  };

  const handleSaveTask = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    setError('');
    setSuccessMsg('');
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        assigneeType: 'agent',
        assignedAgent: form.assignedAgent,
        priority: form.priority,
        status: form.status,
        startDate: form.startDate || null,
        dueDate: form.dueDate || null,
        parentTaskId: form.parentTaskId || null,
        dependencies: form.dependencies,
        attachments: form.attachmentName.trim()
          ? [{ name: form.attachmentName.trim(), url: form.attachmentUrl.trim() }]
          : [],
      };
      if (editingId) {
        await taskService.updateTask(editingId, payload);
        setSuccessMsg('Task updated.');
      } else {
        await taskService.createTask(payload);
        setSuccessMsg('Task created.');
      }
      setModalOpen(false);
      await fetchTasks();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save task.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTask = async (id) => {
    setError('');
    try {
      await taskService.deleteTask(id);
      setSuccessMsg('Task deleted.');
      await fetchTasks();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete task.');
    }
  };

  const handleExecuteTask = async (id) => {
    setExecutingId(id);
    setError('');
    setSuccessMsg('');
    try {
      const res = await taskService.executeTask(id);
      setSuccessMsg(`Task execution status: ${res.data?.execution?.status || 'updated'}`);
      await fetchTasks();
    } catch (err) {
      setError(err.response?.data?.message || 'Task execution failed.');
    } finally {
      setExecutingId('');
    }
  };

  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!detailTask || !commentText.trim()) return;
    try {
      const res = await taskService.addComment(detailTask._id, commentText.trim());
      setDetailTask(res.data);
      setCommentText('');
      await fetchTasks();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add comment.');
    }
  };

  const handleCheckOverdue = async () => {
    try {
      const res = await notificationService.checkDeadlines();
      setSuccessMsg(`Checked deadlines: ${res.createdCount || 0} new overdue alert(s) created.`);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to check deadlines.');
    }
  };

  return (
    <Container fluid className="py-4">
      <Row className="mb-4 align-items-center">
        <Col>
          <h2 className="mb-1 fw-bold">Task Management</h2>
          <p className="text-muted mb-0">
            Create dependency-aware tasks, assign specialist agents, track deadlines, and execute safely.
          </p>
        </Col>
        <Col xs="auto" className="d-flex gap-2">
          <Button variant="outline-warning" onClick={handleCheckOverdue}>
            Check Overdue Alerts
          </Button>
          <Button variant="primary" onClick={openCreateModal}>
            + New Task
          </Button>
        </Col>
      </Row>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')}>{error}</Alert>}
      {successMsg && <Alert variant="success" dismissible onClose={() => setSuccessMsg('')}>{successMsg}</Alert>}

      {/* Search, Filter & Sort */}
      <Card className="mb-4 shadow-sm">
        <Card.Body>
          <Row className="g-2 align-items-center">
            <Col md={4}>
              <Form.Control
                size="sm"
                placeholder="Search title, description, or agent..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && fetchTasks()}
              />
            </Col>
            <Col md={2}>
              <Form.Select size="sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All Statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </Form.Select>
            </Col>
            <Col md={2}>
              <Form.Select size="sm" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                <option value="">All Priorities</option>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Form.Select>
            </Col>
            <Col md={2}>
              <Form.Select size="sm" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                <option value="createdAt">Sort: Created</option>
                <option value="priority">Sort: Priority</option>
                <option value="dueDate">Sort: Due Date</option>
                <option value="status">Sort: Status</option>
              </Form.Select>
            </Col>
            <Col md={2} className="d-grid">
              <Button size="sm" variant="outline-secondary" onClick={fetchTasks}>
                Apply / Refresh
              </Button>
            </Col>
          </Row>
        </Card.Body>
      </Card>

      {/* Tasks Table */}
      <Card className="shadow-sm">
        <Card.Body className="p-0">
          {loading ? (
            <div className="text-center py-5"><Spinner animation="border" /></div>
          ) : tasks.length === 0 ? (
            <div className="text-center py-5 text-muted">No tasks found.</div>
          ) : (
            <div className="table-responsive">
              <Table hover className="mb-0 align-middle">
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Agent</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Readiness / Due</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t._id}>
                      <td>
                        <div className="fw-semibold">{t.title}</div>
                        <small className="text-muted">
                          {t.dependencies?.length > 0 && `Deps: ${t.dependencies.length} `}
                          {t.comments?.length > 0 && `| Comments: ${t.comments.length}`}
                        </small>
                      </td>
                      <td><Badge bg="dark">{t.assignedAgent}</Badge></td>
                      <td><Badge bg={PRIORITY_VARIANTS[t.priority] || 'secondary'}>{t.priority}</Badge></td>
                      <td>
                        <Badge
                          bg={STATUS_VARIANTS[t.status] || 'secondary'}
                          text={t.status === 'Waiting for Approval' ? 'dark' : undefined}
                        >
                          {t.status}
                        </Badge>
                      </td>
                      <td>
                        {t.isBlocked && <Badge bg="warning" text="dark" className="me-1">Blocked</Badge>}
                        {t.isReady && <Badge bg="success" className="me-1">Ready</Badge>}
                        {t.isOverdue && <Badge bg="danger" className="me-1">Overdue</Badge>}
                        {t.dueDate && (
                          <small className="text-muted d-block">
                            Due: {new Date(t.dueDate).toLocaleDateString()}
                          </small>
                        )}
                      </td>
                      <td className="text-end text-nowrap">
                        <Button
                          size="sm"
                          variant="outline-success"
                          className="me-1"
                          disabled={t.isBlocked || executingId === t._id || t.status === 'Completed'}
                          onClick={() => handleExecuteTask(t._id)}
                        >
                          {executingId === t._id ? 'Running...' : 'Execute'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline-info"
                          className="me-1"
                          onClick={() => setDetailTask(t)}
                        >
                          Details
                        </Button>
                        <Button
                          size="sm"
                          variant="outline-primary"
                          className="me-1"
                          onClick={() => openEditModal(t)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline-danger"
                          onClick={() => handleDeleteTask(t._id)}
                        >
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card.Body>
      </Card>

      {/* Create/Edit Task Modal */}
      <Modal show={modalOpen} onHide={() => setModalOpen(false)} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>{editingId ? 'Edit Task' : 'Create Task'}</Modal.Title>
        </Modal.Header>
        <Form onSubmit={handleSaveTask}>
          <Modal.Body>
            <Row className="g-3">
              <Col md={8}>
                <Form.Label className="small">Title</Form.Label>
                <Form.Control
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
              </Col>
              <Col md={4}>
                <Form.Label className="small">Priority</Form.Label>
                <Form.Select
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                >
                  {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                </Form.Select>
              </Col>
              <Col md={12}>
                <Form.Label className="small">Description</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </Col>
              <Col md={6}>
                <Form.Label className="small">Assigned Specialist Agent</Form.Label>
                <Form.Select
                  value={form.assignedAgent}
                  onChange={(e) => setForm({ ...form, assignedAgent: e.target.value })}
                >
                  {AGENTS.map((a) => <option key={a} value={a}>{a}</option>)}
                </Form.Select>
              </Col>
              <Col md={6}>
                <Form.Label className="small">Status</Form.Label>
                <Form.Select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                >
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </Form.Select>
              </Col>
              <Col md={6}>
                <Form.Label className="small">Start Date</Form.Label>
                <Form.Control
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                />
              </Col>
              <Col md={6}>
                <Form.Label className="small">Due Date</Form.Label>
                <Form.Control
                  type="date"
                  value={form.dueDate}
                  onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                />
              </Col>
              <Col md={6}>
                <Form.Label className="small">Attachment Name (optional)</Form.Label>
                <Form.Control
                  value={form.attachmentName}
                  onChange={(e) => setForm({ ...form, attachmentName: e.target.value })}
                />
              </Col>
              <Col md={6}>
                <Form.Label className="small">Attachment URL (optional)</Form.Label>
                <Form.Control
                  value={form.attachmentUrl}
                  onChange={(e) => setForm({ ...form, attachmentUrl: e.target.value })}
                />
              </Col>
              <Col md={12}>
                <Form.Label className="small">Prerequisite Dependencies</Form.Label>
                <div className="border rounded p-2" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                  {tasks.filter((t) => t._id !== editingId).length === 0 ? (
                    <small className="text-muted">No other tasks available.</small>
                  ) : (
                    tasks
                      .filter((t) => t._id !== editingId)
                      .map((t) => (
                        <Form.Check
                          key={t._id}
                          type="checkbox"
                          id={`dep-${t._id}`}
                          label={`${t.title} (${t.status})`}
                          checked={form.dependencies.includes(t._id)}
                          onChange={() => toggleDependency(t._id)}
                        />
                      ))
                  )}
                </div>
              </Col>
            </Row>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Task'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      {/* Details, Comments & Activity Modal */}
      <Modal show={!!detailTask} onHide={() => setDetailTask(null)} size="lg" scrollable>
        <Modal.Header closeButton>
          <Modal.Title>{detailTask?.title}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {detailTask && (
            <>
              <p>{detailTask.description || 'No description.'}</p>
              {detailTask.lastExecutionId && (
                <Alert variant="info" className="py-2">
                  Linked Execution:{' '}
                  <Link to={`/executions/${detailTask.lastExecutionId}`}>
                    View Execution &amp; Approvals
                  </Link>
                </Alert>
              )}
              <h6 className="mt-3">Comments ({detailTask.comments?.length || 0})</h6>
              <div className="mb-3 d-flex flex-column gap-2">
                {(detailTask.comments || []).map((c, idx) => (
                  <Card key={idx} className="border p-2">
                    <div className="small fw-semibold">{c.authorName}</div>
                    <div className="small">{c.text}</div>
                  </Card>
                ))}
              </div>
              <Form onSubmit={handleAddComment} className="d-flex gap-2 mb-4">
                <Form.Control
                  size="sm"
                  placeholder="Add comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                />
                <Button size="sm" type="submit">Post</Button>
              </Form>

              <h6>Activity History</h6>
              <ul className="small text-muted">
                {(detailTask.activityHistory || []).map((a, idx) => (
                  <li key={idx}>
                    <strong>{a.action}</strong> by {a.actorName}: {a.details} (
                    {new Date(a.createdAt).toLocaleString()})
                  </li>
                ))}
              </ul>
            </>
          )}
        </Modal.Body>
      </Modal>
    </Container>
  );
}
