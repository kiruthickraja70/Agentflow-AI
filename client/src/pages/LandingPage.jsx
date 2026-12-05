import React from 'react';
import { Container, Row, Col, Card, Button, Badge } from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { 
  FiZap, 
  FiCpu, 
  FiShield, 
  FiGitPullRequest, 
  FiCheckCircle, 
  FiArrowRight, 
  FiLayers 
} from 'react-icons/fi';

const LandingPage = () => {
  return (
    <div className="bg-body min-vh-100">
      {/* Navbar */}
      <nav className="navbar navbar-expand-lg border-bottom px-4 py-3">
        <Container fluid>
          <div className="d-flex align-items-center gap-2">
            <div 
              className="rounded-3 text-white d-flex align-items-center justify-content-center"
              style={{ width: '38px', height: '38px', background: 'var(--primary-gradient)' }}
            >
              <FiCpu size={22} />
            </div>
            <span className="h4 mb-0 fw-bold">Agentflow <span className="text-primary">AI</span></span>
          </div>
          <div className="d-flex align-items-center gap-3">
            <Link to="/login" className="btn btn-outline-primary px-4 fw-medium">Sign In</Link>
            <Link to="/register" className="btn btn-primary px-4 fw-medium">Get Started</Link>
          </div>
        </Container>
      </nav>

      {/* Hero Section */}
      <section className="py-5 text-center">
        <Container className="py-5">
          <Badge bg="primary" className="bg-opacity-10 text-primary border border-primary border-opacity-25 px-3 py-2 rounded-pill mb-3">
            Next-Gen Autonomous Agent Orchestration
          </Badge>
          <h1 className="display-4 fw-extrabold mb-4">
            Autonomous Problem Resolution <br />
            <span className="text-primary" style={{ background: 'var(--primary-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              From Intent to Verified Execution
            </span>
          </h1>
          <p className="lead text-secondary mx-auto mb-4" style={{ maxWidth: '720px' }}>
            Agentflow AI coordinates specialized autonomous agents across IT troubleshooting, document intelligence, email processing, and business operations with controlled human-in-the-loop approvals.
          </p>
          <div className="d-flex justify-content-center gap-3">
            <Link to="/register" className="btn btn-primary btn-lg px-4 d-flex align-items-center gap-2 shadow">
              Open Agent Console <FiArrowRight />
            </Link>
            <Link to="/login" className="btn btn-outline-secondary btn-lg px-4">
              Live Demo Access
            </Link>
          </div>
        </Container>
      </section>

      {/* Core Workflow Pillars */}
      <section className="py-5 bg-body-tertiary">
        <Container>
          <div className="text-center mb-5">
            <h3 className="fw-bold">The Agentic Execution Loop</h3>
            <p className="text-secondary">Deterministic problem resolution with 7 resilient stages</p>
          </div>
          <Row className="g-4">
            {[
              { title: '1. Understand', desc: 'Natural language classification and requirement extraction', icon: FiZap },
              { title: '2. Plan', desc: 'Dynamic DAG generation and specialist agent routing', icon: FiGitPullRequest },
              { title: '3. Research', desc: 'Qdrant RAG vector retrieval & grounded document search', icon: FiLayers },
              { title: '4. Execute', desc: 'Controlled tool invocations with human-in-the-loop approval', icon: FiShield },
              { title: '5. Validate', desc: 'Outcome verification and multi-criteria output scoring', icon: FiCheckCircle },
            ].map((step, idx) => {
              const Icon = step.icon;
              return (
                <Col md key={idx}>
                  <Card className="card-modern h-100 border-0 p-3 text-center">
                    <div className="mx-auto mb-3 text-primary">
                      <Icon size={28} />
                    </div>
                    <h6 className="fw-bold mb-2">{step.title}</h6>
                    <p className="text-secondary small mb-0">{step.desc}</p>
                  </Card>
                </Col>
              );
            })}
          </Row>
        </Container>
      </section>
    </div>
  );
};

export default LandingPage;
