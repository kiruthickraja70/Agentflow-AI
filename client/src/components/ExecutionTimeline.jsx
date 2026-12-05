import React from 'react';
import { Card, Badge } from 'react-bootstrap';
import {
  FiPlay,
  FiCheckCircle,
  FiAlertTriangle,
  FiShield,
  FiPauseCircle,
  FiXCircle,
  FiRefreshCw,
  FiClock,
} from 'react-icons/fi';

const EVENT_CONFIG = {
  EXECUTION_STARTED: { color: 'primary', icon: FiPlay },
  STEP_STARTED: { color: 'info', icon: FiClock },
  TOOL_INVOKING: { color: 'info', icon: FiClock },
  STEP_COMPLETED: { color: 'success', icon: FiCheckCircle },
  VALIDATION_PASSED: { color: 'success', icon: FiCheckCircle },
  STEP_FAILED: { color: 'danger', icon: FiXCircle },
  VALIDATION_FAILED: { color: 'danger', icon: FiAlertTriangle },
  RECOVERY_ATTEMPT: { color: 'warning', icon: FiRefreshCw },
  RECOVERY_ON_STARTUP: { color: 'warning', icon: FiRefreshCw },
  APPROVAL_REQUIRED: { color: 'warning', icon: FiShield },
  APPROVAL_GRANTED: { color: 'success', icon: FiShield },
  APPROVAL_REJECTED: { color: 'danger', icon: FiShield },
  APPROVAL_EXPIRED: { color: 'danger', icon: FiClock },
  APPROVAL_INVALID_ATTEMPT: { color: 'danger', icon: FiAlertTriangle },
  APPROVAL_DUPLICATE_ATTEMPT: { color: 'warning', icon: FiAlertTriangle },
  EXECUTION_PAUSED: { color: 'secondary', icon: FiPauseCircle },
  EXECUTION_RESUMED: { color: 'primary', icon: FiPlay },
  EXECUTION_COMPLETED: { color: 'success', icon: FiCheckCircle },
  EXECUTION_FAILED: { color: 'danger', icon: FiXCircle },
  EXECUTION_CANCELLED: { color: 'secondary', icon: FiXCircle },
};

const ExecutionTimeline = ({ events = [], loading = false }) => {
  if (loading && events.length === 0) {
    return (
      <Card className="card-modern border-0 shadow-sm p-4 text-center text-secondary">
        Loading execution timeline...
      </Card>
    );
  }

  if (!events || events.length === 0) {
    return (
      <Card className="card-modern border-0 shadow-sm p-4 text-center text-secondary">
        No timeline events recorded yet.
      </Card>
    );
  }

  return (
    <Card className="card-modern border-0 shadow-sm p-4">
      <h6 className="fw-bold mb-3">Execution Event Timeline ({events.length})</h6>
      <div className="d-flex flex-column gap-3">
        {events.map((evt, idx) => {
          const cfg = EVENT_CONFIG[evt.eventType] || { color: 'secondary', icon: FiClock };
          const Icon = cfg.icon;
          return (
            <div
              key={evt._id || idx}
              className="d-flex align-items-start gap-3 pb-3 border-bottom last-border-0"
            >
              <div
                className={`rounded-circle p-2 bg-${cfg.color} bg-opacity-10 text-${cfg.color} flex-shrink-0`}
              >
                <Icon size={16} />
              </div>
              <div className="flex-grow-1">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                  <div className="d-flex align-items-center gap-2">
                    <Badge bg={cfg.color} className="bg-opacity-75">
                      {evt.eventType}
                    </Badge>
                    <span className="fw-semibold small">{evt.agentName}</span>
                    {evt.stepNumber && (
                      <Badge bg="light" text="dark" className="border">
                        Step {evt.stepNumber}
                      </Badge>
                    )}
                  </div>
                  <span className="text-secondary font-monospace" style={{ fontSize: '0.75rem' }}>
                    {new Date(evt.timestamp).toLocaleString()}
                  </span>
                </div>
                <div className="small text-body">{evt.message}</div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
};

export default ExecutionTimeline;
