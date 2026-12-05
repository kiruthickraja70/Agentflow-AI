import React, { useEffect, useState } from 'react';
import { Container, Row, Col, Card, Table, Spinner, Alert, ProgressBar } from 'react-bootstrap';
import analyticsService from '../services/analyticsService';

export default function Analytics() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const res = await analyticsService.getAnalytics();
        setData(res.data);
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load analytics.');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  if (loading) {
    return (
      <Container className="py-5 text-center">
        <Spinner animation="border" />
      </Container>
    );
  }

  return (
    <Container fluid className="py-4">
      <Row className="mb-4">
        <Col>
          <h2 className="mb-1 fw-bold">Operations Analytics</h2>
          <p className="text-muted mb-0">
            Real-time metrics aggregated directly from MongoDB Atlas tasks, workflows, and execution logs.
          </p>
        </Col>
      </Row>

      {error && <Alert variant="danger">{error}</Alert>}

      {data && (
        <>
          <Row className="g-3 mb-4">
            <Col md={3}>
              <Card className="shadow-sm h-100">
                <Card.Body>
                  <small className="text-muted">Total Tasks</small>
                  <h3 className="fw-bold mb-0">{data.tasks.total}</h3>
                  <small className="text-success">{data.tasks.completed} completed</small>
                </Card.Body>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="shadow-sm h-100">
                <Card.Body>
                  <small className="text-muted">Pending / Overdue Tasks</small>
                  <h3 className="fw-bold mb-0">{data.tasks.pending}</h3>
                  <small className="text-danger">{data.tasks.overdue} overdue</small>
                </Card.Body>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="shadow-sm h-100">
                <Card.Body>
                  <small className="text-muted">Workflow Success Rate</small>
                  <h3 className="fw-bold mb-0">{data.workflows.successRate}%</h3>
                  <ProgressBar now={data.workflows.successRate} className="mt-2" />
                </Card.Body>
              </Card>
            </Col>
            <Col md={3}>
              <Card className="shadow-sm h-100">
                <Card.Body>
                  <small className="text-muted">Avg Execution Duration</small>
                  <h3 className="fw-bold mb-0">{data.workflows.avgExecutionDurationMs} ms</h3>
                  <small className="text-muted">{data.workflows.totalExecutions} total executions</small>
                </Card.Body>
              </Card>
            </Col>
          </Row>

          <Card className="shadow-sm">
            <Card.Header className="py-3"><h5 className="mb-0">Specialist Agent Activity</h5></Card.Header>
            <Card.Body className="p-0">
              {data.agentActivity.length === 0 ? (
                <div className="p-4 text-muted text-center">No agent executions recorded yet.</div>
              ) : (
                <Table hover className="mb-0 align-middle">
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>Total Steps</th>
                      <th>Completed</th>
                      <th>Failed</th>
                      <th>Avg Step Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.agentActivity.map((a) => (
                      <tr key={a.agent}>
                        <td className="fw-semibold">{a.agent}</td>
                        <td>{a.totalSteps}</td>
                        <td className="text-success">{a.completedSteps}</td>
                        <td className="text-danger">{a.failedSteps}</td>
                        <td>{a.avgDurationMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card.Body>
          </Card>
        </>
      )}
    </Container>
  );
}
