import React, { useEffect, useState } from 'react';
import { Row, Col, Card, Button, Badge, Table, ProgressBar, Spinner, Alert } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import MetricCard from '../components/MetricCard';
import analyticsService from '../services/analyticsService';
import { executionService } from '../services/executionService';
import {
  FiCheckCircle,
  FiAlertCircle,
  FiZap,
  FiGitPullRequest,
  FiPlay,
  FiRefreshCw,
} from 'react-icons/fi';

const Dashboard = () => {
  const [analytics, setAnalytics] = useState(null);
  const [executions, setExecutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboardData = async () => {
    setLoading(true);
    setError('');
    try {
      const [anaRes, execRes] = await Promise.all([
        analyticsService.getAnalytics(),
        executionService.getExecutions({ limit: 5 }),
      ]);
      setAnalytics(anaRes.data || null);
      setExecutions(execRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
    const token = localStorage.getItem('agentflow_token');
    if (!token) return;
    const socketUrl = (import.meta.env.VITE_API_URL || '').replace('/api/v1', '') || '/';
    const socket = io(socketUrl, { auth: { token }, transports: ['websocket', 'polling'] });
    const onUpdate = () => loadDashboardData();
    socket.on('task_updated', onUpdate);
    socket.on('workflow_updated', onUpdate);
    socket.on('notification_created', onUpdate);
    return () => socket.disconnect();
  }, []);

  const taskStats = analytics?.tasks || { total: 0, completed: 0, pending: 0, overdue: 0 };
  const wfStats = analytics?.workflows || {
    totalWorkflows: 0,
    totalExecutions: 0,
    completedExecutions: 0,
    failedExecutions: 0,
    successRate: 0,
    avgExecutionDurationMs: 0,
  };
  const agentActivity = analytics?.agentActivity || [];

  return (
    <div>
      {/* Header Banner */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <h3 className="fw-bold mb-1">Agentflow Operations Console</h3>
          <p className="text-secondary mb-0">
            Live multi-agent orchestration, task metrics, and execution status from MongoDB Atlas
          </p>
        </div>
        <div className="d-flex gap-2">
          <Button
            variant="outline-secondary"
            size="sm"
            onClick={loadDashboardData}
            disabled={loading}
            className="d-flex align-items-center gap-1"
          >
            <FiRefreshCw /> Refresh
          </Button>
          <Link to="/solve" className="btn btn-primary d-flex align-items-center gap-2 shadow-sm">
            <FiZap /> Submit Real Problem
          </Link>
          <Link to="/workflows" className="btn btn-outline-secondary d-flex align-items-center gap-2">
            <FiGitPullRequest /> Open Workflow Builder
          </Link>
        </div>
      </div>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {loading && !analytics ? (
        <div className="text-center py-5">
          <Spinner animation="border" />
          <p className="text-muted mt-2 mb-0">Loading live operations metrics...</p>
        </div>
      ) : (
        <>
          {/* Real KPI Metric Cards */}
          <Row className="g-3 mb-4">
            <Col md={6} xl={3}>
              <MetricCard
                title="Total Tasks"
                value={String(taskStats.total)}
                change={`${taskStats.pending} pending`}
                isPositive={true}
                icon={FiZap}
                color="primary"
                subtitle={`${taskStats.completed} completed / ${taskStats.overdue} overdue`}
              />
            </Col>
            <Col md={6} xl={3}>
              <MetricCard
                title="Execution Success Rate"
                value={`${wfStats.successRate}%`}
                change={`${wfStats.completedExecutions} passed`}
                isPositive={wfStats.successRate >= 50 || wfStats.totalExecutions === 0}
                icon={FiCheckCircle}
                color="success"
                subtitle={`${wfStats.totalExecutions} total execution(s)`}
              />
            </Col>
            <Col md={6} xl={3}>
              <MetricCard
                title="Saved Workflows"
                value={String(wfStats.totalWorkflows)}
                change={`${wfStats.avgExecutionDurationMs} ms avg`}
                isPositive={true}
                icon={FiGitPullRequest}
                color="info"
                subtitle="Automated DAG pipelines"
              />
            </Col>
            <Col md={6} xl={3}>
              <MetricCard
                title="Failed Executions"
                value={String(wfStats.failedExecutions)}
                change={`${taskStats.overdue} overdue tasks`}
                isPositive={wfStats.failedExecutions === 0}
                icon={FiAlertCircle}
                color="danger"
                subtitle="Tracked in Execution History"
              />
            </Col>
          </Row>

          {/* Main Content Grid */}
          <Row className="g-4 mb-4">
            {/* Real Agent Activity Table */}
            <Col lg={8}>
              <Card className="card-modern border-0 shadow-sm h-100">
                <Card.Header className="bg-transparent border-0 pt-3 px-3 d-flex justify-content-between align-items-center">
                  <div>
                    <h6 className="fw-bold mb-0">Specialist Agent Activity</h6>
                    <small className="text-secondary">Aggregated directly from persisted execution steps</small>
                  </div>
                  <Link to="/agents" className="btn btn-sm btn-outline-primary">
                    Open Agent Directory
                  </Link>
                </Card.Header>
                <Card.Body className="px-3 pb-3">
                  {agentActivity.length === 0 ? (
                    <div className="text-center py-4 text-muted small">
                      No agent step executions recorded yet. Run a problem, task, or workflow to see live metrics.
                    </div>
                  ) : (
                    <Table hover responsive className="align-middle mb-0">
                      <thead>
                        <tr className="small text-secondary">
                          <th>AGENT NAME</th>
                          <th>STEPS RUN</th>
                          <th>SUCCESS RATE</th>
                          <th>AVG DURATION</th>
                          <th>FAILED</th>
                        </tr>
                      </thead>
                      <tbody className="small">
                        {agentActivity.map((agent) => {
                          const rate =
                            agent.totalSteps > 0
                              ? Math.round((agent.completedSteps / agent.totalSteps) * 100)
                              : 0;
                          return (
                            <tr key={agent.agent}>
                              <td className="fw-bold">{agent.agent}</td>
                              <td>{agent.totalSteps}</td>
                              <td>
                                <div className="d-flex align-items-center gap-2">
                                  <ProgressBar now={rate} variant="primary" style={{ width: '60px', height: '6px' }} />
                                  <span className="fw-semibold">{rate}%</span>
                                </div>
                              </td>
                              <td>{agent.avgDurationMs} ms</td>
                              <td>
                                <Badge bg={agent.failedSteps > 0 ? 'danger' : 'secondary'}>
                                  {agent.failedSteps}
                                </Badge>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </Table>
                  )}
                </Card.Body>
              </Card>
            </Col>

            {/* Recent Executions + Quick Launch */}
            <Col lg={4}>
              <Card className="card-modern border-0 shadow-sm h-100">
                <Card.Header className="bg-transparent border-0 pt-3 px-3 d-flex justify-content-between align-items-center">
                  <div>
                    <h6 className="fw-bold mb-0">Recent Executions</h6>
                    <small className="text-secondary">Latest runs from `/api/v1/executions`</small>
                  </div>
                  <Link to="/executions" className="small text-decoration-none">View all</Link>
                </Card.Header>
                <Card.Body className="px-3 pb-3 d-flex flex-column justify-content-between">
                  {executions.length === 0 ? (
                    <p className="text-muted small my-3">
                      No executions yet. Submit a problem or run a specialist task to begin.
                    </p>
                  ) : (
                    <div className="d-flex flex-column gap-2 mb-3">
                      {executions.slice(0, 5).map((ex) => (
                        <Link
                          key={ex._id}
                          to={`/executions/${ex._id}`}
                          className="p-2 border rounded text-decoration-none text-body d-flex justify-content-between align-items-center"
                        >
                          <div className="text-truncate me-2">
                            <div className="small fw-semibold text-truncate">
                              {ex.problemId?.title || `Execution ${ex._id.slice(-6)}`}
                            </div>
                            <small className="text-muted">
                              {new Date(ex.createdAt).toLocaleString()}
                            </small>
                          </div>
                          <Badge
                            bg={
                              ex.status === 'completed'
                                ? 'success'
                                : ex.status === 'waiting_approval'
                                  ? 'warning'
                                  : ex.status === 'failed'
                                    ? 'danger'
                                    : 'primary'
                            }
                            text={ex.status === 'waiting_approval' ? 'dark' : undefined}
                          >
                            {ex.status}
                          </Badge>
                        </Link>
                      ))}
                    </div>
                  )}

                  <Link to="/solve" className="btn btn-primary w-100 py-2 d-flex align-items-center justify-content-center gap-2 shadow-sm">
                    <FiPlay size={16} /> Launch Problem Solver
                  </Link>
                </Card.Body>
              </Card>
            </Col>
          </Row>
        </>
      )}
    </div>
  );
};

export default Dashboard;
