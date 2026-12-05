import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Row,
  Col,
  Card,
  Badge,
  Button,
  Alert,
  Spinner,
  ProgressBar,
  Tabs,
  Tab,
} from 'react-bootstrap';
import { useParams, Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import { executionService } from '../services/executionService';
import { useAuth } from '../context/AuthContext';
import ExecutionTimeline from '../components/ExecutionTimeline';
import ApprovalModal from '../components/ApprovalModal';
import ReportViewer from '../components/ReportViewer';
import {
  FiArrowLeft,
  FiPause,
  FiPlay,
  FiXCircle,
  FiShield,
  FiRefreshCw,
  FiCheckCircle,
  FiAlertTriangle,
  FiCpu,
} from 'react-icons/fi';

const STATUS_BADGE = {
  pending: 'secondary',
  running: 'primary',
  waiting_approval: 'warning',
  paused: 'info',
  completed: 'success',
  failed: 'danger',
  cancelled: 'dark',
};

const ExecutionDetails = () => {
  const { id } = useParams();
  const { token } = useAuth();

  const [execution, setExecution] = useState(null);
  const [timeline, setTimeline] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Approval state (raw token kept strictly in component memory, never localStorage)
  const [approvalData, setApprovalData] = useState(null);
  const [approvalToken, setApprovalToken] = useState('');
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [approvalError, setApprovalError] = useState('');

  const fetchedApprovalForStepRef = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const [execRes, timelineRes] = await Promise.all([
        executionService.getExecutionById(id),
        executionService.getExecutionTimeline(id),
      ]);
      const execDoc = execRes.data;
      setExecution(execDoc);
      setTimeline(timelineRes.data || []);

      if (
        execDoc.status === 'waiting_approval' &&
        execDoc.pendingApproval?.stepNumber &&
        fetchedApprovalForStepRef.current !== execDoc.pendingApproval.stepNumber
      ) {
        fetchedApprovalForStepRef.current = execDoc.pendingApproval.stepNumber;
        try {
          const appRes = await executionService.getPendingApproval(id);
          setApprovalData(appRes.data);
          if (appRes.data.approvalToken) {
            setApprovalToken(appRes.data.approvalToken);
          }
          setShowApprovalModal(true);
        } catch (appErr) {
          setApprovalError(appErr.response?.data?.error || appErr.message);
        }
      }
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to load execution details');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Socket.IO live monitoring subscription
  useEffect(() => {
    if (!token || !id) return;

    const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
    const socket = io(socketUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      socket.emit('join_execution', id);
    });

    const refreshEvents = [
      'execution_started',
      'step_started',
      'step_completed',
      'step_failed',
      'approval_required',
      'approval_granted',
      'approval_rejected',
      'approval_expired',
      'execution_paused',
      'execution_resumed',
      'execution_completed',
      'execution_failed',
    ];

    refreshEvents.forEach((evtName) => {
      socket.on(evtName, () => {
        loadData();
      });
    });

    return () => {
      socket.emit('leave_execution', id);
      socket.disconnect();
    };
  }, [id, token, loadData]);

  const handleControl = async (actionFn, successMessage) => {
    setActionLoading(true);
    setError('');
    setNotice('');
    try {
      await actionFn(id);
      setNotice(successMessage);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Action failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleApproveSubmit = async (payload) => {
    setActionLoading(true);
    setApprovalError('');
    try {
      await executionService.approveStep(id, payload);
      setApprovalToken('');
      setShowApprovalModal(false);
      setNotice('Approval granted. Execution resumed.');
      await loadData();
    } catch (err) {
      setApprovalError(err.response?.data?.error || err.message || 'Approval failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectSubmit = async (payload) => {
    setActionLoading(true);
    setApprovalError('');
    try {
      await executionService.rejectStep(id, payload);
      setApprovalToken('');
      setShowApprovalModal(false);
      setNotice('Action rejected. Execution halted.');
      await loadData();
    } catch (err) {
      setApprovalError(err.response?.data?.error || err.message || 'Rejection failed');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="text-center py-5">
        <Spinner animation="border" variant="primary" />
        <p className="mt-2 small text-secondary">Loading execution state...</p>
      </div>
    );
  }

  if (!execution) {
    return (
      <Alert variant="danger">
        {error || 'Execution record could not be loaded.'}{' '}
        <Link to="/executions">Return to Executions</Link>
      </Alert>
    );
  }

  const progressPct =
    execution.totalSteps > 0
      ? Math.round(((execution.currentStepIndex || 0) / execution.totalSteps) * 100)
      : 0;

  const isTerminal = ['completed', 'failed', 'cancelled'].includes(execution.status);

  return (
    <div className="pb-5">
      {/* Header & Controls */}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <Link to="/executions" className="text-decoration-none small text-secondary d-inline-flex align-items-center gap-1 mb-1">
            <FiArrowLeft /> Back to Executions
          </Link>
          <div className="d-flex align-items-center gap-3">
            <h3 className="fw-bold mb-0">{execution.problemId?.title || 'Execution Monitor'}</h3>
            <Badge
              bg={STATUS_BADGE[execution.status] || 'secondary'}
              text={execution.status === 'waiting_approval' ? 'dark' : undefined}
              className="text-uppercase py-2 px-3"
            >
              {execution.status.replace('_', ' ')}
            </Badge>
          </div>
          <div className="small text-secondary font-monospace mt-1">ID: {execution._id}</div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          <Button variant="outline-secondary" size="sm" onClick={loadData} disabled={actionLoading}>
            <FiRefreshCw className="me-1" /> Refresh
          </Button>
          {execution.status === 'running' && (
            <Button
              variant="warning"
              size="sm"
              disabled={actionLoading}
              onClick={() => handleControl(executionService.pauseExecution, 'Execution paused.')}
            >
              <FiPause className="me-1" /> Pause
            </Button>
          )}
          {execution.status === 'paused' && (
            <Button
              variant="primary"
              size="sm"
              disabled={actionLoading}
              onClick={() => handleControl(executionService.resumeExecution, 'Execution resumed.')}
            >
              <FiPlay className="me-1" /> Resume
            </Button>
          )}
          {!isTerminal && (
            <Button
              variant="outline-danger"
              size="sm"
              disabled={actionLoading}
              onClick={() => handleControl(executionService.cancelExecution, 'Execution cancelled.')}
            >
              <FiXCircle className="me-1" /> Cancel
            </Button>
          )}
        </div>
      </div>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')} className="small">
          {error}
        </Alert>
      )}
      {approvalError && !showApprovalModal && (
        <Alert variant="danger" dismissible onClose={() => setApprovalError('')} className="small">
          {approvalError}
        </Alert>
      )}
      {notice && (
        <Alert variant="info" dismissible onClose={() => setNotice('')} className="small">
          {notice}
        </Alert>
      )}

      {/* Rejected / Expired Approval Banners */}
      {execution.pendingApproval?.status === 'rejected' && (
        <Alert variant="danger" className="shadow-sm mb-4 small">
          <strong>Approval Rejected:</strong> Execution halted at Step {execution.pendingApproval.stepNumber} ({execution.pendingApproval.toolName}). Reason: {execution.pendingApproval.rejectionReason || 'Rejected by operator'}
        </Alert>
      )}
      {execution.pendingApproval?.status === 'expired' && (
        <Alert variant="danger" className="shadow-sm mb-4 small">
          <strong>Approval Expired:</strong> The approval challenge for Step {execution.pendingApproval.stepNumber} ({execution.pendingApproval.toolName}) expired before authorization.
        </Alert>
      )}

      {/* Pending Approval Banner */}
      {execution.status === 'waiting_approval' && (
        <Alert variant="warning" className="d-flex flex-wrap justify-content-between align-items-center gap-3 shadow-sm mb-4">
          <div className="d-flex align-items-center gap-2">
            <FiShield size={22} />
            <div>
              <strong>Human Approval Required:</strong> Step {execution.pendingApproval?.stepNumber} ({execution.pendingApproval?.toolName}) is paused awaiting your authorization.
            </div>
          </div>
          <Button variant="warning" className="fw-semibold border border-dark" onClick={() => setShowApprovalModal(true)}>
            Review & Authorize Step
          </Button>
        </Alert>
      )}

      {/* Overview Metrics */}
      <Row className="g-3 mb-4">
        <Col md={3}>
          <Card className="card-modern border-0 shadow-sm p-3 h-100">
            <div className="small text-secondary fw-semibold">Progress</div>
            <div className="fw-bold fs-4 mb-1">
              {execution.currentStepIndex || 0} / {execution.totalSteps || 1} Steps
            </div>
            <ProgressBar
              now={progressPct}
              variant={execution.status === 'failed' ? 'danger' : 'primary'}
              style={{ height: '6px' }}
            />
          </Card>
        </Col>
        <Col md={3}>
          <Card className="card-modern border-0 shadow-sm p-3 h-100">
            <div className="small text-secondary fw-semibold">Active / Last Agent</div>
            <div className="fw-bold fs-6 mt-1 d-flex align-items-center gap-2">
              <FiCpu className="text-primary" /> {execution.currentAgent || 'Dispatch Agent'}
            </div>
          </Card>
        </Col>
        <Col md={3}>
          <Card className="card-modern border-0 shadow-sm p-3 h-100">
            <div className="small text-secondary fw-semibold">Started At</div>
            <div className="small fw-semibold mt-1">
              {execution.startedAt ? new Date(execution.startedAt).toLocaleString() : '—'}
            </div>
          </Card>
        </Col>
        <Col md={3}>
          <Card className="card-modern border-0 shadow-sm p-3 h-100">
            <div className="small text-secondary fw-semibold">Completed At</div>
            <div className="small fw-semibold mt-1">
              {execution.completedAt ? new Date(execution.completedAt).toLocaleString() : 'In Progress'}
            </div>
          </Card>
        </Col>
      </Row>

      {/* Tabs: Step Results, Timeline, Final Report */}
      <Tabs defaultActiveKey="steps" className="mb-4">
        <Tab eventKey="steps" title={`Step Results (${execution.stepResults?.length || 0})`}>
          <div className="d-flex flex-column gap-3 mt-3">
            {(!execution.stepResults || execution.stepResults.length === 0) && (
              <Card className="card-modern border-0 shadow-sm p-4 text-center text-secondary">
                No step results persisted yet.
              </Card>
            )}
            {(execution.stepResults || []).map((st, idx) => (
              <Card key={idx} className="card-modern border-0 shadow-sm p-4">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <div className="d-flex align-items-center gap-2">
                    <Badge bg={st.status === 'passed' ? 'success' : st.status === 'waiting_approval' ? 'warning' : 'danger'}>
                      Step {st.stepNumber}: {st.status.toUpperCase()}
                    </Badge>
                    <span className="fw-bold">{st.action}</span>
                  </div>
                  <div className="d-flex align-items-center gap-2">
                    <Badge bg="secondary" className="bg-opacity-10 text-body border">
                      {st.agent}
                    </Badge>
                    {st.toolName && (
                      <Badge bg="info" className="font-monospace">
                        {st.toolName}
                      </Badge>
                    )}
                    {st.dryRun && (
                      <Badge bg="warning" text="dark">
                        DRY-RUN
                      </Badge>
                    )}
                    <Badge bg={st.validationStatus === 'PASSED' ? 'success' : st.validationStatus === 'PENDING' ? 'secondary' : 'danger'}>
                      Validation: {st.validationStatus}
                    </Badge>
                  </div>
                </div>

                {st.errorMessage && (
                  <Alert variant="danger" className="small py-2 mb-2">
                    <FiAlertTriangle className="me-1" />
                    <strong>[{st.errorCategory || 'ERROR'}]</strong> {st.errorMessage}
                  </Alert>
                )}

                {Array.isArray(st.validationDefects) && st.validationDefects.length > 0 && (
                  <div className="mt-2 small text-danger">
                    <strong>Validation Defects:</strong>
                    <ul className="mb-1 ps-3">
                      {st.validationDefects.map((d, dIdx) => (
                        <li key={dIdx}>{d}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {st.toolOutput && (
                  <div className="mt-2">
                    <div className="small text-secondary fw-semibold mb-1">Captured Tool Output:</div>
                    <pre className="p-2 rounded bg-body-tertiary border small mb-0" style={{ maxHeight: '180px', overflow: 'auto' }}>
                      {JSON.stringify(st.toolOutput, null, 2)}
                    </pre>
                  </div>
                )}

                {st.recoveryHistory && st.recoveryHistory.length > 0 && (
                  <div className="mt-2 small">
                    <div className="text-warning fw-semibold">
                      Retries: {st.retryCount} | Recovery Attempts Logged: {st.recoveryHistory.length}
                    </div>
                    <ul className="mb-0 ps-3 text-secondary">
                      {st.recoveryHistory.map((r, rIdx) => (
                        <li key={rIdx}>
                          Attempt #{r.attempt}: <code>{r.errorCategory}</code> → <code>{r.actionTaken}</code>
                          {r.backoffSeconds ? ` (${r.backoffSeconds}s backoff)` : ''} — {r.errorMessage}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </Tab>

        <Tab eventKey="timeline" title={`Event Timeline (${timeline.length})`}>
          <div className="mt-3">
            <ExecutionTimeline events={timeline} />
          </div>
        </Tab>

        <Tab eventKey="report" title="Final Report">
          <div className="mt-3">
            {execution.finalReport && execution.finalReport.summary ? (
              <ReportViewer report={execution.finalReport} executionId={execution._id} />
            ) : (
              <Card className="card-modern border-0 shadow-sm p-4 text-center text-secondary">
                Final report will be generated once all steps complete or execution terminates.
              </Card>
            )}
          </div>
        </Tab>
      </Tabs>

      {/* Human Approval Gate Modal */}
      <ApprovalModal
        show={showApprovalModal}
        onHide={() => setShowApprovalModal(false)}
        approvalData={approvalData}
        approvalToken={approvalToken}
        onApprove={handleApproveSubmit}
        onReject={handleRejectSubmit}
        submitting={actionLoading}
        error={approvalError}
      />
    </div>
  );
};

export default ExecutionDetails;
