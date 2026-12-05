import React, { useState } from 'react';
import { Card, Form, Button, Alert, Spinner } from 'react-bootstrap';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { FiCpu, FiLock, FiMail, FiArrowRight } from 'react-icons/fi';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await login(email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const fillDemoCredentials = () => {
    setEmail('admin@agentflow.ai');
    setPassword('Password123!');
  };

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center bg-body-tertiary p-3">
      <div style={{ width: '100%', maxWidth: '440px' }}>
        <div className="text-center mb-4">
          <div 
            className="rounded-3 text-white d-inline-flex align-items-center justify-content-center mb-2"
            style={{ width: '48px', height: '48px', background: 'var(--primary-gradient)' }}
          >
            <FiCpu size={26} />
          </div>
          <h3 className="fw-bold mb-1">Agentflow AI</h3>
          <p className="text-secondary small">Autonomous Multi-Agent Problem Resolution</p>
        </div>

        <Card className="card-modern border-0 shadow-lg p-4">
          <h5 className="fw-bold mb-3">Sign In to Console</h5>

          {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}

          <Form onSubmit={handleSubmit}>
            <Form.Group className="mb-3" controlId="email">
              <Form.Label className="small fw-semibold">Email Address</Form.Label>
              <div className="input-group">
                <span className="input-group-text bg-body border-end-0 text-secondary">
                  <FiMail size={16} />
                </span>
                <Form.Control
                  type="email"
                  placeholder="name@company.com"
                  className="border-start-0"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            </Form.Group>

            <Form.Group className="mb-4" controlId="password">
              <div className="d-flex justify-content-between align-items-center">
                <Form.Label className="small fw-semibold">Password</Form.Label>
              </div>
              <div className="input-group">
                <span className="input-group-text bg-body border-end-0 text-secondary">
                  <FiLock size={16} />
                </span>
                <Form.Control
                  type="password"
                  placeholder="••••••••"
                  className="border-start-0"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </Form.Group>

            <Button 
              type="submit" 
              variant="primary" 
              className="w-100 py-2 fw-semibold d-flex align-items-center justify-content-center gap-2 mb-3 shadow"
              disabled={loading}
            >
              {loading ? (
                <>
                  <Spinner size="sm" animation="border" /> Signing in...
                </>
              ) : (
                <>
                  Enter Agentflow Console <FiArrowRight />
                </>
              )}
            </Button>

            <div className="text-center">
              <button 
                type="button" 
                onClick={fillDemoCredentials}
                className="btn btn-link btn-sm text-decoration-none text-secondary"
              >
                Prefill Demo Credentials
              </button>
            </div>
          </Form>

          <div className="border-top pt-3 mt-3 text-center small text-secondary">
            Don't have an account?{' '}
            <Link to="/register" className="text-primary fw-semibold text-decoration-none">
              Create Account
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
};

export default Login;
