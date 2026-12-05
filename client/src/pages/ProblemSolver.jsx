import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Row,
  Col,
  Card,
  Form,
  Button,
  Badge,
  Alert,
  Spinner,
  ProgressBar,
  ListGroup
} from 'react-bootstrap';
import { problemService } from '../services/problemService';
import { executionService } from '../services/executionService';
import {
  FiZap,
  FiCpu,
  FiCheckCircle,
  FiAlertTriangle,
  FiLayers,
  FiShield,
  FiFileText,
  FiArrowRight,
  FiPaperclip,
  FiClock,
  FiHelpCircle,
  FiThumbsUp
} from 'react-icons/fi';

const PRESET_TEMPLATES = [
  {
    label: 'IT: MongoDB Connection Failure',
    title: 'MongoDB connection timeout on port 27017',
    category: 'it_support',
    priority: 'high',
    desc: 'Application fails to connect to MongoDB on port 27017. Server logs show connection refused with error code ECONNREFUSED. Need log analysis and service remediation.'
  },
  {
    label: 'Email: Inbox Triage & Task Creation',
    title: 'Process client support inquiries and draft responses',
    category: 'email_task',
    priority: 'medium',
    desc: 'Review incoming customer messages from today, summarize action items with deadlines, draft contextual responses, and create tasks for the team.'
  },
  {
    label: 'Doc: Invoice Reconciliation',
    title: 'Extract quarterly supplier invoices and check totals',
    category: 'document_intelligence',
    priority: 'medium',
    desc: 'Extract line items and taxes from attached quarterly invoice PDF, verify mathematical totals, and prepare structured summary for the accounting ledger.'
  }
];

const ProblemSolver = () => {
  const navigate = useNavigate();
  // Stepper state: 1 = Submit, 2 = Understanding & Clarification, 3 = Plan & Approval
  const [currentStep, setCurrentStep] = useState(1);

  // Form inputs
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState('medium');
  const [attachments, setAttachments] = useState([]);

  // Async states
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Problem & Plan Data
  const [activeProblem, setActiveProblem] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [clarificationAnswers, setClarificationAnswers] = useState({});
  const [plan, setPlan] = useState(null);
  const [isApproved, setIsApproved] = useState(false);

  // Load a preset template
  const applyTemplate = (tmpl) => {
    setTitle(tmpl.title);
    setCategory(tmpl.category);
    setPriority(tmpl.priority);
    setDescription(tmpl.desc);
    setError('');
  };

  // Mock file attachment handler
  const handleFileUpload = (e) => {
    const files = Array.from(e.target.files);
    const newAttachments = files.map((f) => ({
      filename: f.name,
      mimeType: f.type || 'application/octet-stream',
      size: f.size,
    }));
    setAttachments((prev) => [...prev, ...newAttachments]);
  };

  // Step 1: Submit Problem to MongoDB and trigger Understanding Agent
  const handleProblemSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // 1. Save problem in MongoDB
      const res = await problemService.createProblem({
        title,
        description,
        category,
        priority,
        attachments,
      });

      const problemData = res.data;
      setActiveProblem(problemData);

      // 2. Trigger Understanding Agent Analysis
      const analyzeRes = await problemService.analyzeProblem(problemData._id);
      setActiveProblem(analyzeRes.data.problem);
      setAnalysis(analyzeRes.data.analysis);

      // Initialize clarification answers
      const initialAnswers = {};
      (analyzeRes.data.analysis.clarification_questions || []).forEach((q) => {
        initialAnswers[q] = '';
      });
      setClarificationAnswers(initialAnswers);

      // Advance to Step 2
      setCurrentStep(2);
      setSuccessMsg('Understanding Agent analyzed problem intent and requirements.');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Problem submission failed');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Submit Clarifications & Formulate Execution Plan with Planner Agent
  const handleGeneratePlan = async () => {
    setError('');
    setLoading(true);

    try {
      const res = await problemService.planProblem(activeProblem._id, clarificationAnswers);
      setActiveProblem(res.data.problem);
      setPlan(res.data.plan);
      setIsApproved(res.data.plan.isApproved);
      setCurrentStep(3);
      setSuccessMsg('Planner Agent successfully constructed the Directed Acyclic Graph (DAG) execution plan.');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Plan generation failed');
    } finally {
      setLoading(false);
    }
  };

  // Step 3: Human Approval for Execution Plan
  const handleApprovePlan = async () => {
    setError('');
    setLoading(true);

    try {
      const res = await problemService.approvePlan(activeProblem._id);
      setPlan(res.data.plan);
      setIsApproved(true);
      setSuccessMsg('Execution plan verified and approved. Ready to start autonomous execution.');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Plan approval failed');
    } finally {
      setLoading(false);
    }
  };

  // Start Execution (Milestone 3.5)
  const handleStartExecution = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await executionService.startExecution(activeProblem._id);
      navigate(`/executions/${res.data._id}`);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to start execution');
      setLoading(false);
    }
  };

  // Restart / Reset
  const handleReset = () => {
    setCurrentStep(1);
    setTitle('');
    setDescription('');
    setCategory('general');
    setPriority('medium');
    setAttachments([]);
    setActiveProblem(null);
    setAnalysis(null);
    setPlan(null);
    setIsApproved(false);
    setError('');
    setSuccessMsg('');
  };

  return (
    <div className="pb-5">
      {/* Page Header */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <h3 className="fw-bold mb-1 d-flex align-items-center gap-2">
            <FiZap className="text-primary" /> AI Problem Solver
          </h3>
          <p className="text-secondary mb-0">
            Intelligent problem understanding, specialist agent routing, and structured execution planning
          </p>
        </div>
        {currentStep > 1 && (
          <Button variant="outline-secondary" size="sm" onClick={handleReset}>
            Start New Problem
          </Button>
        )}
      </div>

      {/* 3-Step Execution Progress Bar */}
      <Card className="card-modern border-0 mb-4 p-3 shadow-sm">
        <div className="d-flex justify-content-between align-items-center mb-2">
          <div className={`small fw-bold ${currentStep >= 1 ? 'text-primary' : 'text-secondary'}`}>
            1. Problem Ingestion
          </div>
          <div className={`small fw-bold ${currentStep >= 2 ? 'text-primary' : 'text-secondary'}`}>
            2. Understanding & Clarification
          </div>
          <div className={`small fw-bold ${currentStep >= 3 ? 'text-primary' : 'text-secondary'}`}>
            3. Planner Agent & Approval
          </div>
        </div>
        <ProgressBar
          now={currentStep === 1 ? 33 : currentStep === 2 ? 66 : 100}
          variant="primary"
          style={{ height: '6px' }}
        />
      </Card>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="small mb-4">{error}</Alert>}
      {successMsg && <Alert variant="success" dismissible onClose={() => setSuccessMsg('')} className="small mb-4">{successMsg}</Alert>}

      {/* STAGE 1: Problem Submission Form */}
      {currentStep === 1 && (
        <Row className="g-4">
          <Col lg={8}>
            <Card className="card-modern border-0 shadow-sm p-4">
              <h5 className="fw-bold mb-3">Describe Your Problem</h5>
              <Form onSubmit={handleProblemSubmit}>
                <Form.Group className="mb-3" controlId="problemTitle">
                  <Form.Label className="small fw-semibold">Problem Title</Form.Label>
                  <Form.Control
                    type="text"
                    placeholder="e.g., MongoDB database connection refused on port 27017"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </Form.Group>

                <Row className="mb-3">
                  <Col md={6}>
                    <Form.Group controlId="problemCategory">
                      <Form.Label className="small fw-semibold">Category Hint (Optional)</Form.Label>
                      <Form.Select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      >
                        <option value="general">Auto-Detect / General</option>
                        <option value="it_support">IT & Infrastructure Support</option>
                        <option value="email_task">Email & Task Intelligence</option>
                        <option value="document_intelligence">Document Intelligence & RAG</option>
                        <option value="business_ops">Business Operations & Invoicing</option>
                        <option value="career">Career & Resume Analysis</option>
                      </Form.Select>
                    </Form.Group>
                  </Col>

                  <Col md={6}>
                    <Form.Group controlId="problemPriority">
                      <Form.Label className="small fw-semibold">Priority Level</Form.Label>
                      <Form.Select
                        value={priority}
                        onChange={(e) => setPriority(e.target.value)}
                      >
                        <option value="low">Low Priority</option>
                        <option value="medium">Medium Priority</option>
                        <option value="high">High Priority</option>
                        <option value="urgent">Urgent / Critical</option>
                      </Form.Select>
                    </Form.Group>
                  </Col>
                </Row>

                <Form.Group className="mb-3" controlId="problemDesc">
                  <Form.Label className="small fw-semibold">Detailed Description / Stack Trace / Context</Form.Label>
                  <Form.Control
                    as="textarea"
                    rows={5}
                    placeholder="Provide full context, technical logs, error codes, or goals..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                  />
                  <div className="small text-secondary mt-1">Minimum 10 characters required.</div>
                </Form.Group>

                {/* Supporting File Uploads */}
                <Form.Group className="mb-4" controlId="fileUpload">
                  <Form.Label className="small fw-semibold d-flex align-items-center gap-1">
                    <FiPaperclip /> Supporting Documents or Logs (PDF, DOCX, TXT, LOG)
                  </Form.Label>
                  <Form.Control
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                  />
                  {attachments.length > 0 && (
                    <div className="d-flex flex-wrap gap-2 mt-2">
                      {attachments.map((att, idx) => (
                        <Badge key={idx} bg="light" text="dark" className="border py-1 px-2">
                          <FiFileText className="me-1" /> {att.filename}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Form.Group>

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-100 fw-semibold d-flex align-items-center justify-content-center gap-2 shadow"
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <Spinner size="sm" animation="border" /> Understanding Agent Analyzing...
                    </>
                  ) : (
                    <>
                      Analyze Problem with Understanding Agent <FiArrowRight />
                    </>
                  )}
                </Button>
              </Form>
            </Card>
          </Col>

          {/* Sidebar Templates & Agent Guidance */}
          <Col lg={4}>
            <Card className="card-modern border-0 shadow-sm p-4 mb-4">
              <h6 className="fw-bold mb-3 d-flex align-items-center gap-2">
                <FiCpu className="text-primary" /> Preset Problem Templates
              </h6>
              <p className="small text-secondary mb-3">
                Select a real-world scenario to test the multi-agent understanding and planning pipeline instantly:
              </p>
              <div className="d-flex flex-column gap-2">
                {PRESET_TEMPLATES.map((tmpl, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => applyTemplate(tmpl)}
                    className="btn btn-outline-secondary btn-sm text-start p-2 rounded-3"
                  >
                    <div className="fw-semibold text-body">{tmpl.label}</div>
                    <div className="small text-muted text-truncate">{tmpl.title}</div>
                  </button>
                ))}
              </div>
            </Card>

            <Card className="card-modern border-0 shadow-sm p-4">
              <h6 className="fw-bold mb-2">Understanding Agent Protocol</h6>
              <p className="small text-secondary mb-0">
                The Understanding Agent will validate requirements, classify domain intent, identify missing operational parameters, and recommend specialist agents.
              </p>
            </Card>
          </Col>
        </Row>
      )}

      {/* STAGE 2: Understanding Agent Results & Clarification Questions */}
      {currentStep === 2 && analysis && (
        <Row className="g-4">
          <Col lg={8}>
            <Card className="card-modern border-0 shadow-sm p-4 mb-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h5 className="fw-bold mb-0">Understanding Agent Insights</h5>
                <div className="d-flex align-items-center gap-2">
                  <Badge bg={analysis.source === 'gemini' ? 'success' : 'secondary'} className="py-2 px-2">
                    {analysis.source === 'gemini' ? 'Gemini 1.5 Flash' : 'Deterministic Fallback'}
                  </Badge>
                  <Badge bg="primary" className="py-2 px-3">
                    Category: {analysis.category.toUpperCase()}
                  </Badge>
                </div>
              </div>

              <div className="p-3 bg-body-tertiary rounded-3 border mb-4">
                <div className="d-flex justify-content-between align-items-center mb-1">
                  <div className="small text-secondary fw-semibold text-uppercase">Detected Core Intent</div>
                  {analysis.llm_status && (
                    <span className="small text-muted" style={{ fontSize: '0.75rem' }}>{analysis.llm_status}</span>
                  )}
                </div>
                <div className="fw-bold text-body">{analysis.detected_intent}</div>
              </div>

              {/* Requirements Extracted */}
              <h6 className="fw-bold mb-2">Identified Requirements</h6>
              <ListGroup className="mb-4">
                {analysis.requirements.map((req, idx) => (
                  <ListGroup.Item key={idx} className="small d-flex align-items-center gap-2 border-0 bg-transparent px-0 py-1">
                    <FiCheckCircle className="text-success flex-shrink-0" />
                    <span>{req}</span>
                  </ListGroup.Item>
                ))}
              </ListGroup>

              {/* Missing Information & Clarification Questions */}
              {analysis.clarification_questions && analysis.clarification_questions.length > 0 && (
                <div className="mb-4">
                  <div className="d-flex align-items-center gap-2 mb-2 text-warning">
                    <FiAlertTriangle />
                    <h6 className="fw-bold mb-0 text-body">Clarification Questions (Missing Information Detected)</h6>
                  </div>
                  <p className="small text-secondary mb-3">
                    The Understanding Agent detected incomplete operational parameters. Answering these allows the Planner Agent to optimize the DAG plan:
                  </p>

                  {analysis.clarification_questions.map((q, idx) => (
                    <Form.Group key={idx} className="mb-3">
                      <Form.Label className="small fw-semibold d-flex align-items-center gap-2">
                        <FiHelpCircle className="text-primary" /> {q}
                      </Form.Label>
                      <Form.Control
                        type="text"
                        placeholder="Provide details (or leave empty to use recommended defaults)..."
                        value={clarificationAnswers[q] || ''}
                        onChange={(e) =>
                          setClarificationAnswers({ ...clarificationAnswers, [q]: e.target.value })
                        }
                      />
                    </Form.Group>
                  ))}
                </div>
              )}

              <Button
                variant="primary"
                size="lg"
                onClick={handleGeneratePlan}
                className="w-100 fw-semibold d-flex align-items-center justify-content-center gap-2 shadow"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <Spinner size="sm" animation="border" /> Formulating DAG Plan with Planner Agent...
                  </>
                ) : (
                  <>
                    Formulate Execution Plan with Planner Agent <FiArrowRight />
                  </>
                )}
              </Button>
            </Card>
          </Col>

          {/* Specialist Agents Assigned */}
          <Col lg={4}>
            <Card className="card-modern border-0 shadow-sm p-4">
              <h6 className="fw-bold mb-3 d-flex align-items-center gap-2">
                <FiLayers className="text-primary" /> Selected Specialist Fleet
              </h6>
              <p className="small text-secondary mb-3">
                The Understanding Agent has mapped this problem to the following specialist AI agents:
              </p>
              <div className="d-flex flex-column gap-2">
                {(analysis.recommended_specialists || []).map((ag, i) => (
                  <div key={i} className="p-3 rounded-3 bg-body-tertiary border d-flex align-items-center gap-3">
                    <div className="p-2 rounded-circle bg-primary bg-opacity-10 text-primary">
                      <FiCpu size={20} />
                    </div>
                    <div>
                      <div className="fw-bold small">{ag}</div>
                      <div className="text-secondary" style={{ fontSize: '0.75rem' }}>Autonomous Domain Worker</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </Col>
        </Row>
      )}

      {/* STAGE 3: Planner Agent Execution Plan & Human Approval */}
      {currentStep === 3 && plan && (
        <Row className="g-4">
          <Col lg={8}>
            <Card className="card-modern border-0 shadow-sm p-4 mb-4">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <div>
                  <h5 className="fw-bold mb-1">Generated Execution Plan</h5>
                  <span className="small text-secondary font-monospace">Plan ID: {plan.planId}</span>
                </div>
                <div className="d-flex gap-2">
                  <Badge bg="info" className="py-2 px-3 d-flex align-items-center gap-1">
                    <FiClock /> ~{plan.estimatedDurationSeconds}s Est. Duration
                  </Badge>
                  <Badge bg={isApproved ? 'success' : 'warning'} className="py-2 px-3">
                    {isApproved ? 'PLAN APPROVED' : 'PENDING APPROVAL'}
                  </Badge>
                </div>
              </div>

              {plan.requiresHumanApproval && (
                <Alert variant="warning" className="small d-flex align-items-start gap-2 mb-4">
                  <FiShield size={18} className="flex-shrink-0 mt-1" />
                  <div>
                    <strong>Human Approval Gate Required:</strong> {plan.approvalSummary || 'Sensitive actions require explicit human operator confirmation before execution.'}
                  </div>
                </Alert>
              )}

              {/* DAG Execution Steps Timeline */}
              <h6 className="fw-bold mb-3">Directed Acyclic Graph (DAG) Execution Steps</h6>
              <div className="d-flex flex-column gap-3 mb-4">
                {plan.steps.map((st, idx) => (
                  <Card key={idx} className="border shadow-none rounded-3 p-3 bg-body">
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <div className="d-flex align-items-center gap-2">
                        <span className="badge bg-primary rounded-circle d-flex align-items-center justify-content-center" style={{ width: '24px', height: '24px' }}>
                          {st.stepNumber}
                        </span>
                        <span className="fw-bold text-body">{st.action}</span>
                      </div>
                      <Badge bg="secondary" className="bg-opacity-10 text-body border">
                        {st.agent}
                      </Badge>
                    </div>
                    <p className="small text-secondary mb-2 ps-4 ms-1">{st.description}</p>
                    <div className="d-flex align-items-center gap-2 ps-4 ms-1">
                      {st.dependsOn && st.dependsOn.length > 0 && (
                        <span className="badge bg-light text-secondary border" style={{ fontSize: '0.7rem' }}>
                          Depends on Step {st.dependsOn.join(', ')}
                        </span>
                      )}
                      {st.requiresApproval && (
                        <span className="badge bg-danger-subtle text-danger border border-danger-subtle" style={{ fontSize: '0.7rem' }}>
                          Requires Human Approval: {st.approvalReason}
                        </span>
                      )}
                    </div>
                  </Card>
                ))}
              </div>

              {/* Approval Action */}
              <div className="p-3 bg-body-tertiary rounded-3 border d-flex flex-wrap justify-content-between align-items-center gap-3">
                <div>
                  <div className="fw-bold small">Operator Plan Sign-off</div>
                  <div className="text-secondary small">
                    {isApproved
                      ? 'Plan is verified and locked. Ready for autonomous execution dispatch in Phase 3.'
                      : 'Review the proposed agent steps above and grant approval to proceed.'}
                  </div>
                </div>

                {!isApproved ? (
                  <Button
                    variant="success"
                    onClick={handleApprovePlan}
                    className="fw-semibold d-flex align-items-center gap-2 px-4 shadow-sm"
                    disabled={loading}
                  >
                    {loading ? <Spinner size="sm" animation="border" /> : <FiThumbsUp />}
                    Approve Execution Plan
                  </Button>
                ) : (
                  <div className="d-flex flex-wrap gap-2">
                    <Button variant="outline-success" disabled className="d-flex align-items-center gap-2">
                      <FiCheckCircle /> Plan Approved
                    </Button>
                    <Button
                      variant="primary"
                      onClick={handleStartExecution}
                      disabled={loading}
                      className="fw-semibold d-flex align-items-center gap-2 shadow-sm"
                    >
                      {loading ? <Spinner size="sm" animation="border" /> : <FiZap />}
                      Start Execution
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </Col>

          {/* Problem Overview & Metadata */}
          <Col lg={4}>
            <Card className="card-modern border-0 shadow-sm p-4 mb-4">
              <h6 className="fw-bold mb-3">Problem Summary</h6>
              <div className="mb-2">
                <span className="text-secondary small">Title:</span>
                <div className="fw-semibold">{activeProblem?.title}</div>
              </div>
              <div className="mb-2">
                <span className="text-secondary small">Status:</span>
                <div>
                  <span className="badge bg-primary-subtle text-primary">{activeProblem?.status}</span>
                </div>
              </div>
              <div className="mb-2">
                <span className="text-secondary small">Category:</span>
                <div>
                  <span className="badge bg-secondary-subtle text-body">{activeProblem?.category}</span>
                </div>
              </div>
              <div>
                <span className="text-secondary small">Priority:</span>
                <div>
                  <span className="badge bg-warning-subtle text-dark">{activeProblem?.priority}</span>
                </div>
              </div>
            </Card>

            <Card className="card-modern border-0 shadow-sm p-4">
              <h6 className="fw-bold mb-2">Phase 2 Verification Status</h6>
              <div className="small text-success d-flex align-items-center gap-2 mb-1">
                <FiCheckCircle /> Understanding Agent verified
              </div>
              <div className="small text-success d-flex align-items-center gap-2 mb-1">
                <FiCheckCircle /> Clarification detection active
              </div>
              <div className="small text-success d-flex align-items-center gap-2 mb-1">
                <FiCheckCircle /> Planner Agent DAG generated
              </div>
              <div className="small text-success d-flex align-items-center gap-2">
                <FiCheckCircle /> MongoDB persistence confirmed
              </div>
            </Card>
          </Col>
        </Row>
      )}
    </div>
  );
};

export default ProblemSolver;
