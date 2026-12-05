import React, { useState } from 'react';
import { Modal, Button, Alert, Badge, Form, Spinner } from 'react-bootstrap';
import { FiShield, FiThumbsUp, FiThumbsDown, FiClock } from 'react-icons/fi';

const ApprovalModal = ({
  show,
  onHide,
  approvalData,
  approvalToken,
  onApprove,
  onReject,
  submitting,
  error,
}) => {
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectInput, setShowRejectInput] = useState(false);

  if (!approvalData) return null;

  const handleApproveClick = () => {
    onApprove({
      approvalToken: approvalToken || '',
      stepNumber: approvalData.stepNumber,
      toolName: approvalData.toolName,
      toolInput: approvalData.toolInput || {},
    });
  };

  const handleRejectClick = () => {
    onReject({
      stepNumber: approvalData.stepNumber,
      reason: rejectReason.trim() || 'Rejected by operator',
    });
  };

  return (
    <Modal show={show} onHide={onHide} size="lg" centered backdrop="static">
      <Modal.Header closeButton className="border-bottom">
        <Modal.Title className="d-flex align-items-center gap-2 fs-5 fw-bold">
          <FiShield className="text-warning" />
          Human Approval Required — Step {approvalData.stepNumber}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body className="p-4">
        {error && (
          <Alert variant="danger" className="small">
            {error}
          </Alert>
        )}

        <Alert variant="warning" className="small mb-3">
          <strong>Security Gate Active:</strong> {approvalData.approvalReason || 'This sensitive action requires explicit operator authorization before execution.'}
        </Alert>

        <div className="row g-3 mb-3">
          <div className="col-md-6">
            <div className="p-3 rounded-3 bg-body-tertiary border">
              <div className="small text-secondary fw-semibold">Action</div>
              <div className="fw-bold">{approvalData.action}</div>
            </div>
          </div>
          <div className="col-md-6">
            <div className="p-3 rounded-3 bg-body-tertiary border">
              <div className="small text-secondary fw-semibold">Bound Allowlisted Tool</div>
              <div className="fw-bold font-monospace text-primary">{approvalData.toolName}</div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="p-3 rounded-3 bg-body-tertiary border">
              <div className="small text-secondary fw-semibold">Requesting Agent</div>
              <div className="fw-semibold">{approvalData.requestingAgent || 'Execution Agent'}</div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="p-3 rounded-3 bg-body-tertiary border">
              <div className="small text-secondary fw-semibold">Risk Level</div>
              <Badge bg={approvalData.riskLevel === 'high' ? 'danger' : 'warning'} text={approvalData.riskLevel === 'high' ? undefined : 'dark'} className="text-uppercase mt-1">
                {approvalData.riskLevel || 'high'}
              </Badge>
            </div>
          </div>
          <div className="col-md-4">
            <div className="p-3 rounded-3 bg-body-tertiary border">
              <div className="small text-secondary fw-semibold">Affected Resource</div>
              <div className="small fw-semibold text-break">{approvalData.affectedResource || approvalData.toolName}</div>
            </div>
          </div>
        </div>
        <div className="small text-secondary font-monospace mb-3">
          Execution ID: {approvalData.executionId}
        </div>

        <div className="mb-3">
          <div className="small text-secondary fw-semibold mb-1">
            Immutable Bound Parameters (SHA-256 Verified)
          </div>
          <pre className="p-3 rounded-3 bg-body-tertiary border small mb-1" style={{ maxHeight: '180px', overflow: 'auto' }}>
            {JSON.stringify(approvalData.toolInput || {}, null, 2)}
          </pre>
          <div className="text-secondary font-monospace" style={{ fontSize: '0.72rem' }}>
            Param Hash: {approvalData.paramHash}
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <Badge bg="info" className="py-2 px-3 d-flex align-items-center gap-1">
            <FiClock /> Expires: {new Date(approvalData.expiresAt).toLocaleString()}
          </Badge>
          {approvalToken ? (
            <Badge bg="success" className="py-2 px-3">
              One-Time Cryptographic Token Loaded in Memory
            </Badge>
          ) : (
            <Badge bg="secondary" className="py-2 px-3">
              One-Time Token Already Retrieved
            </Badge>
          )}
        </div>

        {showRejectInput && (
          <Form.Group className="mt-3">
            <Form.Label className="small fw-semibold">Rejection Reason (Optional)</Form.Label>
            <Form.Control
              type="text"
              placeholder="Explain why this action is rejected..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </Form.Group>
        )}
      </Modal.Body>
      <Modal.Footer className="border-top justify-content-between">
        <div>
          {!showRejectInput ? (
            <Button
              variant="outline-danger"
              onClick={() => setShowRejectInput(true)}
              disabled={submitting}
              className="d-flex align-items-center gap-2"
            >
              <FiThumbsDown /> Reject Action
            </Button>
          ) : (
            <Button
              variant="danger"
              onClick={handleRejectClick}
              disabled={submitting}
              className="d-flex align-items-center gap-2"
            >
              {submitting ? <Spinner size="sm" animation="border" /> : <FiThumbsDown />}
              Confirm Rejection
            </Button>
          )}
        </div>
        <div className="d-flex gap-2">
          <Button variant="outline-secondary" onClick={onHide} disabled={submitting}>
            Close
          </Button>
          <Button
            variant="success"
            onClick={handleApproveClick}
            disabled={submitting || !approvalToken}
            className="d-flex align-items-center gap-2 fw-semibold"
          >
            {submitting ? <Spinner size="sm" animation="border" /> : <FiThumbsUp />}
            Approve & Execute Step
          </Button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

export default ApprovalModal;
