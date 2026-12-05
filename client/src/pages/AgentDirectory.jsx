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
  ProgressBar,
  Table,
} from 'react-bootstrap';
import agentService from '../services/agentService';

export default function AgentDirectory() {
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedAgent, setSelectedAgent] = useState('');
  const [task, setTask] = useState('');
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState(null);

  // Optional specialist context fields
  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [csvContent, setCsvContent] = useState('');
  const [targetRole, setTargetRole] = useState('Senior Software Engineer');
  const [resumeText, setResumeText] = useState('');
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    const loadAgents = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await agentService.getAgents();
        setAgents(res.data || []);
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load specialist agents.');
      } finally {
        setLoading(false);
      }
    };
    loadAgents();
  }, []);

  const isSheetsListingTask =
    /\b(google\s+sheets?|spreadsheets?|gsheets?|list_google_sheets)\b/i.test(task) &&
    !/\b(append|add\s+(?:a\s+)?row|insert\s+(?:a\s+)?row|write\s+(?:a\s+)?row)\b/i.test(task);

  const handleExecute = async (e) => {
    e.preventDefault();
    if (!task.trim()) return;
    setExecuting(true);
    setError('');
    setResult(null);

    const context = {};
    if (recipient.trim()) context.recipient = recipient.trim();
    if (subject.trim()) context.subject = subject.trim();
    if (csvContent.trim() && !isSheetsListingTask) context.csv_content = csvContent.trim();
    if (targetRole.trim()) context.target_role = targetRole.trim();
    if (resumeText.trim()) context.resume_text = resumeText.trim();
    if (errorText.trim()) context.error_text = errorText.trim();

    try {
      const res = await agentService.executeAgentTask({
        task: task.trim(),
        preferredAgent: selectedAgent || null,
        context,
      });
      setResult(res.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Agent task execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  const execution = result?.execution;
  const stepResult = execution?.stepResults?.[0];
  const toolOutput = stepResult?.toolOutput;

  return (
    <Container fluid className="py-4">
      <Row className="mb-4">
        <Col>
          <h2 className="mb-1 fw-bold">Specialist Agent Directory</h2>
          <p className="text-muted mb-0">
            Inspect specialist capabilities, route tasks through the allowlisted LangGraph tool registry, and monitor execution &amp; approval status.
          </p>
        </Col>
      </Row>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {/* Agent Cards */}
      {loading ? (
        <div className="text-center py-5">
          <Spinner animation="border" />
          <p className="text-muted mt-2">Loading specialist directory...</p>
        </div>
      ) : (
        <Row className="g-3 mb-4">
          {agents.map((agent) => {
            const isSelected = selectedAgent === agent.name;
            return (
              <Col md={6} lg={4} key={agent.id}>
                <Card
                  className={`h-100 shadow-sm ${isSelected ? 'border-primary border-2' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setSelectedAgent(isSelected ? '' : agent.name)}
                >
                  <Card.Body className="d-flex flex-column">
                    <div className="d-flex justify-content-between align-items-start mb-2">
                      <Card.Title className="h5 mb-0">{agent.name}</Card.Title>
                      <Badge bg={agent.tools_ready ? 'success' : 'warning'}>
                        {agent.tools_ready ? 'Ready' : 'Partial'}
                      </Badge>
                    </div>
                    <Card.Text className="text-muted small mb-3">{agent.description}</Card.Text>

                    <div className="mb-3">
                      <small className="fw-semibold d-block mb-1">Capabilities</small>
                      <ul className="small ps-3 mb-0">
                        {(agent.capabilities || []).map((cap, idx) => (
                          <li key={idx}>{cap}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-auto">
                      <small className="fw-semibold d-block mb-1">Allowlisted Tools</small>
                      <div className="d-flex flex-wrap gap-1">
                        {(agent.supported_tools || []).map((t) => {
                          const needsApproval = (agent.requires_approval_tools || []).includes(t);
                          return (
                            <Badge
                              key={t}
                              bg={needsApproval ? 'warning' : 'secondary'}
                              text={needsApproval ? 'dark' : undefined}
                              title={needsApproval ? 'Requires human approval' : 'Safe allowlisted tool'}
                            >
                              {t}
                              {needsApproval ? ' (Approval)' : ''}
                            </Badge>
                          );
                        })}
                      </div>
                    </div>
                  </Card.Body>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      {/* Task Routing & Execution Panel */}
      <Card className="mb-4 shadow-sm">
        <Card.Header className="py-3">
          <h5 className="mb-0">Route &amp; Execute Specialist Task</h5>
        </Card.Header>
        <Card.Body>
          <Form onSubmit={handleExecute}>
            <Row className="g-3 mb-3">
              <Col md={4}>
                <Form.Group controlId="agentSelect">
                  <Form.Label className="small text-muted">Target Specialist</Form.Label>
                  <Form.Select
                    value={selectedAgent}
                    onChange={(e) => setSelectedAgent(e.target.value)}
                    disabled={executing}
                  >
                    <option value="">Auto-Route (Best Specialist)</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.name}>
                        {a.name}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={8}>
                <Form.Group controlId="agentTaskInput">
                  <Form.Label className="small text-muted">Task / Instruction</Form.Label>
                  <Form.Control
                    type="text"
                    placeholder="e.g., Analyze Q1 CSV revenue, Debug MongoDB timeout, Draft or send email, Evaluate resume..."
                    value={task}
                    onChange={(e) => setTask(e.target.value)}
                    disabled={executing}
                  />
                </Form.Group>
              </Col>
            </Row>

            {(selectedAgent === 'Email Agent' || task.toLowerCase().includes('email')) && (
              <Row className="g-3 mb-3">
                <Col md={6}>
                  <Form.Control
                    size="sm"
                    placeholder="Recipient email (e.g. client@company.com)"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                  />
                </Col>
                <Col md={6}>
                  <Form.Control
                    size="sm"
                    placeholder="Email subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                </Col>
              </Row>
            )}

            {(selectedAgent === 'Business Agent' || task.toLowerCase().includes('csv')) && !isSheetsListingTask && (
              <Form.Group className="mb-3">
                <Form.Label className="small text-muted">CSV Data (optional)</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={3}
                  placeholder="month,revenue,cost&#10;Jan,12000,4500&#10;Feb,15500,5000"
                  value={csvContent}
                  onChange={(e) => setCsvContent(e.target.value)}
                />
              </Form.Group>
            )}

            {(selectedAgent === 'Career Agent' || task.toLowerCase().includes('resume')) && (
              <Row className="g-3 mb-3">
                <Col md={4}>
                  <Form.Control
                    size="sm"
                    placeholder="Target Role"
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                  />
                </Col>
                <Col md={8}>
                  <Form.Control
                    as="textarea"
                    rows={2}
                    placeholder="Paste resume summary or skills..."
                    value={resumeText}
                    onChange={(e) => setResumeText(e.target.value)}
                  />
                </Col>
              </Row>
            )}

            {(selectedAgent === 'IT Support Agent' || task.toLowerCase().includes('error')) && (
              <Form.Group className="mb-3">
                <Form.Control
                  size="sm"
                  placeholder="Optional error log / stack trace snippet for debugging..."
                  value={errorText}
                  onChange={(e) => setErrorText(e.target.value)}
                />
              </Form.Group>
            )}

            <Button type="submit" variant="primary" disabled={!task.trim() || executing}>
              {executing ? (
                <>
                  <Spinner size="sm" animation="border" className="me-2" />
                  Executing...
                </>
              ) : (
                'Route & Execute'
              )}
            </Button>
          </Form>
        </Card.Body>
      </Card>

      {/* Execution Result Panel */}
      {execution && (
        <Card className="shadow-sm">
          <Card.Header className="d-flex justify-content-between align-items-center py-3">
            <div>
              <h5 className="mb-0">
                Execution Result — {result.routed?.agent_name}
              </h5>
              <small className="text-muted">
                Tool: <code>{result.routed?.tool_name}</code> | Execution ID: <code>{execution._id}</code>
              </small>
            </div>
            <div className="d-flex align-items-center gap-2">
              <Badge
                bg={
                  execution.status === 'completed'
                    ? 'success'
                    : execution.status === 'waiting_approval'
                    ? 'warning'
                    : 'danger'
                }
                text={execution.status === 'waiting_approval' ? 'dark' : undefined}
              >
                {execution.status}
              </Badge>
              <Link
                to={`/executions/${execution._id}`}
                className="btn btn-sm btn-outline-primary"
              >
                Open Execution Details
              </Link>
            </div>
          </Card.Header>
          <Card.Body>
            {execution.status === 'waiting_approval' && (
              <Alert variant="warning">
                <strong>Human Approval Required:</strong> This sensitive action (
                <code>{result.routed?.tool_name}</code>) is paused awaiting cryptographic operator authorization.{' '}
                <Link to={`/executions/${execution._id}`}>Review &amp; Approve in Execution Details</Link>.
              </Alert>
            )}

            {toolOutput?.chart_data?.datasets?.[0]?.data?.length > 0 && (
              <div className="mb-3">
                <h6>Chart-Ready Analytical Preview ({toolOutput.chart_data.datasets[0].label})</h6>
                {toolOutput.chart_data.labels.map((lbl, idx) => {
                  const val = toolOutput.chart_data.datasets[0].data[idx] || 0;
                  const maxVal = Math.max(...toolOutput.chart_data.datasets[0].data, 1);
                  return (
                    <div key={idx} className="mb-2">
                      <div className="d-flex justify-content-between small">
                        <span>{lbl}</span>
                        <strong>{val}</strong>
                      </div>
                      <ProgressBar now={(val / maxVal) * 100} />
                    </div>
                  );
                })}
              </div>
            )}

            {Array.isArray(toolOutput?.messages) && (
              <div className="mb-3">
                <h6>Retrieved Gmail Messages ({toolOutput.messages.length})</h6>
                {toolOutput.messages.length === 0 ? (
                  <p className="text-muted small mb-0">No Gmail messages matched.</p>
                ) : (
                  <div className="table-responsive">
                    <Table hover size="sm" className="align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Sender</th>
                          <th>Subject</th>
                          <th>Received Date</th>
                          <th>Snippet</th>
                        </tr>
                      </thead>
                      <tbody className="small">
                        {toolOutput.messages.map((m, idx) => (
                          <tr key={m.id || idx}>
                            <td className="fw-semibold">{m.from}</td>
                            <td>{m.subject}</td>
                            <td className="text-muted text-nowrap">{m.date}</td>
                            <td>{m.snippet}</td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                )}
              </div>
            )}

            {Array.isArray(toolOutput?.files) && (
              <div className="mb-3">
                <h6>Retrieved Google Drive Files ({toolOutput.files.length})</h6>
                {toolOutput.files.length === 0 ? (
                  <p className="text-muted small mb-0">No Google Drive files found.</p>
                ) : (
                  <div className="table-responsive">
                    <Table hover size="sm" className="align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>MIME Type</th>
                          <th>Modified Time</th>
                          <th>Owner</th>
                          <th>File ID</th>
                        </tr>
                      </thead>
                      <tbody className="small">
                        {toolOutput.files.map((f, idx) => (
                          <tr key={f.id || idx}>
                            <td className="fw-semibold">{f.name}</td>
                            <td><code>{f.mimeType}</code></td>
                            <td className="text-muted text-nowrap">{f.modifiedTime || '-'}</td>
                            <td>
                              {f.owners?.[0]?.displayName || f.owners?.[0]?.emailAddress || '-'}
                            </td>
                            <td><code>{f.id}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                )}
              </div>
            )}

            {Array.isArray(toolOutput?.spreadsheets) && (
              <div className="mb-3">
                <h6>Retrieved Google Sheets ({toolOutput.spreadsheets.length})</h6>
                {toolOutput.spreadsheets.length === 0 ? (
                  <p className="text-muted small mb-0">No Google Sheets spreadsheets found.</p>
                ) : (
                  <div className="table-responsive">
                    <Table hover size="sm" className="align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Spreadsheet Name</th>
                          <th>Modified Date</th>
                          <th>Owner</th>
                          <th>Spreadsheet ID</th>
                        </tr>
                      </thead>
                      <tbody className="small">
                        {toolOutput.spreadsheets.map((s, idx) => (
                          <tr key={s.id || idx}>
                            <td className="fw-semibold">{s.name}</td>
                            <td className="text-muted text-nowrap">{s.modifiedTime || '-'}</td>
                            <td>
                              {s.owners?.[0]?.displayName || s.owners?.[0]?.emailAddress || '-'}
                            </td>
                            <td><code>{s.id}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                )}
              </div>
            )}

            {Array.isArray(toolOutput?.events) && (
              <div className="mb-3">
                <h6>Upcoming Google Calendar Events ({toolOutput.events.length})</h6>
                {toolOutput.events.length === 0 ? (
                  <p className="text-muted small mb-0">No upcoming Google Calendar events found.</p>
                ) : (
                  <div className="table-responsive">
                    <Table hover size="sm" className="align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Event Title</th>
                          <th>Start</th>
                          <th>End</th>
                          <th>Attendees</th>
                          <th>Link</th>
                          <th>Event ID</th>
                        </tr>
                      </thead>
                      <tbody className="small">
                        {toolOutput.events.map((ev, idx) => (
                          <tr key={ev.id || idx}>
                            <td className="fw-semibold">{ev.title || ev.summary || '(No title)'}</td>
                            <td className="text-muted text-nowrap">{ev.start || '-'}</td>
                            <td className="text-muted text-nowrap">{ev.end || '-'}</td>
                            <td>
                              {Array.isArray(ev.attendees) && ev.attendees.length > 0
                                ? ev.attendees
                                    .map((a) => a.displayName || a.email)
                                    .filter(Boolean)
                                    .join(', ')
                                : '-'}
                            </td>
                            <td>
                              {ev.htmlLink ? (
                                <a href={ev.htmlLink} target="_blank" rel="noreferrer">
                                  Open
                                </a>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td><code>{ev.id}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                )}
              </div>
            )}

            {toolOutput && (
              <pre
                className="p-3 border rounded mb-0"
                style={{ maxHeight: '360px', overflowY: 'auto', fontSize: '0.85rem' }}
              >
                {JSON.stringify(toolOutput, null, 2)}
              </pre>
            )}
          </Card.Body>
        </Card>
      )}
    </Container>
  );
}
