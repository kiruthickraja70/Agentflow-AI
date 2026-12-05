import React, { useState, useEffect, useCallback } from 'react';
import {
  Card,
  Table,
  Badge,
  Button,
  Form,
  InputGroup,
  Spinner,
  Alert,
  Pagination,
  Row,
  Col,
} from 'react-bootstrap';
import { Link } from 'react-router-dom';
import { executionService } from '../services/executionService';
import { FiRefreshCw, FiSearch, FiEye, FiClock, FiZap } from 'react-icons/fi';

const STATUS_BADGE = {
  pending: 'secondary',
  running: 'primary',
  waiting_approval: 'warning',
  paused: 'info',
  completed: 'success',
  failed: 'danger',
  cancelled: 'dark',
};

const PAGE_SIZE = 10;

const Executions = () => {
  const [executions, setExecutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const fetchExecutions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = statusFilter ? { status: statusFilter } : {};
      const res = await executionService.getExecutions(params);
      setExecutions(res.data || []);
      setCurrentPage(1);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to load executions');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchExecutions();
  }, [fetchExecutions]);

  const filtered = executions.filter((ex) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const idMatch = ex._id?.toLowerCase().includes(q);
    const titleMatch = ex.problemId?.title?.toLowerCase().includes(q);
    return idMatch || titleMatch;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="pb-5">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
        <div>
          <h3 className="fw-bold mb-1 d-flex align-items-center gap-2">
            <FiClock className="text-primary" /> Execution History & Monitor
          </h3>
          <p className="text-secondary mb-0">
            Track autonomous agent runs, step progress, approvals, and verified solution reports
          </p>
        </div>
        <div className="d-flex gap-2">
          <Button
            variant="outline-secondary"
            onClick={fetchExecutions}
            disabled={loading}
            className="d-flex align-items-center gap-2"
          >
            <FiRefreshCw className={loading ? 'spin' : ''} /> Refresh
          </Button>
          <Link to="/solve" className="btn btn-primary d-flex align-items-center gap-2">
            <FiZap /> New Problem
          </Link>
        </div>
      </div>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')} className="small">
          {error}
        </Alert>
      )}

      {/* Filters & Search */}
      <Card className="card-modern border-0 shadow-sm p-3 mb-4">
        <Row className="g-3 align-items-center">
          <Col md={6}>
            <InputGroup>
              <InputGroup.Text className="bg-body border-end-0 text-secondary">
                <FiSearch />
              </InputGroup.Text>
              <Form.Control
                type="text"
                placeholder="Search by Execution ID or Problem Title..."
                className="border-start-0"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </InputGroup>
          </Col>
          <Col md={4}>
            <Form.Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="running">Running</option>
              <option value="waiting_approval">Waiting Approval</option>
              <option value="paused">Paused</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </Form.Select>
          </Col>
          <Col md={2} className="text-md-end small text-secondary fw-semibold">
            {filtered.length} Execution(s)
          </Col>
        </Row>
      </Card>

      {/* Executions Table */}
      <Card className="card-modern border-0 shadow-sm">
        <Card.Body className="p-0">
          {loading ? (
            <div className="text-center py-5">
              <Spinner animation="border" variant="primary" />
              <p className="mt-2 small text-secondary">Loading executions...</p>
            </div>
          ) : paginated.length === 0 ? (
            <div className="text-center py-5 px-3">
              <h6 className="fw-bold mb-1">No Executions Found</h6>
              <p className="small text-secondary mb-3">
                Submit a problem in the AI Problem Solver, approve its plan, and start an execution.
              </p>
              <Link to="/solve" className="btn btn-primary btn-sm">
                Open AI Problem Solver
              </Link>
            </div>
          ) : (
            <Table hover responsive className="align-middle mb-0">
              <thead className="table-light">
                <tr className="small text-secondary">
                  <th className="ps-3">EXECUTION ID</th>
                  <th>PROBLEM TITLE</th>
                  <th>STATUS</th>
                  <th>PROGRESS</th>
                  <th>CREATED</th>
                  <th>COMPLETED</th>
                  <th className="text-end pe-3">ACTION</th>
                </tr>
              </thead>
              <tbody className="small">
                {paginated.map((ex) => (
                  <tr key={ex._id}>
                    <td className="ps-3 font-monospace text-secondary">
                      {ex._id.slice(-8)}
                    </td>
                    <td className="fw-semibold">
                      {ex.problemId?.title || 'Untitled Problem'}
                    </td>
                    <td>
                      <Badge
                        bg={STATUS_BADGE[ex.status] || 'secondary'}
                        text={ex.status === 'waiting_approval' ? 'dark' : undefined}
                        className="text-uppercase"
                      >
                        {ex.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td>
                      <span className="fw-semibold">
                        {ex.currentStepIndex || 0} / {ex.totalSteps || 1}
                      </span>{' '}
                      <span className="text-secondary">steps</span>
                    </td>
                    <td className="text-secondary">
                      {new Date(ex.createdAt).toLocaleString()}
                    </td>
                    <td className="text-secondary">
                      {ex.completedAt ? new Date(ex.completedAt).toLocaleString() : '—'}
                    </td>
                    <td className="text-end pe-3">
                      <Link
                        to={`/executions/${ex._id}`}
                        className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-1"
                      >
                        <FiEye size={14} /> Inspect
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card.Body>

        {totalPages > 1 && (
          <Card.Footer className="bg-transparent border-top d-flex justify-content-end py-2">
            <Pagination size="sm" className="mb-0">
              {Array.from({ length: totalPages }).map((_, idx) => (
                <Pagination.Item
                  key={idx + 1}
                  active={idx + 1 === currentPage}
                  onClick={() => setCurrentPage(idx + 1)}
                >
                  {idx + 1}
                </Pagination.Item>
              ))}
            </Pagination>
          </Card.Footer>
        )}
      </Card>
    </div>
  );
};

export default Executions;
