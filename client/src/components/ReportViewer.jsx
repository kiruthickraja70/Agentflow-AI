import React from 'react';
import { Card, Badge, Button, Alert } from 'react-bootstrap';
import { FiCheckCircle, FiAlertCircle, FiDownload, FiFileText } from 'react-icons/fi';

const ReportViewer = ({ report, executionId }) => {
  if (!report || !report.summary) {
    return null;
  }

  const statusColor =
    report.resolutionStatus === 'resolved'
      ? 'success'
      : report.resolutionStatus === 'partially_resolved'
      ? 'warning'
      : report.resolutionStatus === 'waiting_approval'
      ? 'info'
      : 'danger';

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agentflow_report_${executionId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card className="card-modern border-0 shadow-sm p-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div className="d-flex align-items-center gap-2">
          <FiFileText className="text-primary" size={20} />
          <h5 className="fw-bold mb-0">Final Solution & Evidence Report</h5>
        </div>
        <div className="d-flex align-items-center gap-2">
          <Badge bg={statusColor} className="text-uppercase py-2 px-3">
            {report.resolutionStatus?.replace('_', ' ')}
          </Badge>
          <Button variant="outline-secondary" size="sm" onClick={handleDownloadJson} className="d-flex align-items-center gap-1">
            <FiDownload size={14} /> Export JSON
          </Button>
        </div>
      </div>

      <Alert variant={statusColor} className="small mb-4">
        <strong>Summary:</strong> {report.summary}
      </Alert>

      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="p-3 rounded-3 bg-body-tertiary border">
            <div className="small text-secondary fw-semibold">Completed Steps</div>
            <div className="fw-bold text-success fs-5">
              {report.completedSteps?.length || 0}
              {report.completedSteps?.length > 0 && (
                <span className="small fw-normal text-secondary ms-2">
                  (#{report.completedSteps.join(', #')})
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="p-3 rounded-3 bg-body-tertiary border">
            <div className="small text-secondary fw-semibold">Failed Steps</div>
            <div className="fw-bold text-danger fs-5">
              {report.failedSteps?.length || 0}
              {report.failedSteps?.length > 0 && (
                <span className="small fw-normal text-secondary ms-2">
                  (#{report.failedSteps.join(', #')})
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="p-3 rounded-3 bg-body-tertiary border">
            <div className="small text-secondary fw-semibold">Generated At</div>
            <div className="small fw-semibold mt-1">
              {report.generatedAt ? new Date(report.generatedAt).toLocaleString() : 'N/A'}
            </div>
          </div>
        </div>
      </div>

      {/* Captured Evidence */}
      {report.evidence && report.evidence.length > 0 && (
        <div className="mb-3">
          <h6 className="fw-bold mb-2">Captured Execution Evidence</h6>
          <div className="d-flex flex-column gap-2">
            {report.evidence.map((ev, i) => (
              <Card key={i} className="border shadow-none p-3 bg-body-tertiary">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <div className="d-flex align-items-center gap-2">
                    <FiCheckCircle className="text-success" />
                    <span className="fw-bold small">
                      Step {ev.step_number} — {ev.agent}
                    </span>
                    <Badge bg="secondary" className="font-monospace">
                      {ev.tool_name}
                    </Badge>
                    {ev.dry_run && (
                      <Badge bg="warning" text="dark">
                        DRY-RUN
                      </Badge>
                    )}
                  </div>
                  <Badge bg={ev.validation_status === 'PASSED' ? 'success' : 'danger'}>
                    {ev.validation_status}
                  </Badge>
                </div>
                <pre className="small mb-0 bg-body p-2 rounded border" style={{ maxHeight: '160px', overflow: 'auto' }}>
                  {JSON.stringify(ev.output, null, 2)}
                </pre>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Recovery History */}
      {report.recoveryHistory && report.recoveryHistory.length > 0 && (
        <div>
          <h6 className="fw-bold mb-2">Recovery & Retry History</h6>
          <div className="d-flex flex-column gap-2">
            {report.recoveryHistory.map((rec, i) => (
              <div key={i} className="p-2 rounded border bg-body-tertiary small d-flex justify-content-between align-items-center">
                <div>
                  <FiAlertCircle className="text-warning me-2" />
                  <strong>Step {rec.step_number} (Attempt {rec.attempt}):</strong> [{rec.error_category}] {rec.error_message}
                </div>
                <Badge bg="secondary">{rec.action_taken}</Badge>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
};

export default ReportViewer;
