import React, { useState } from 'react';
import { Card, Form, Button, Alert, Spinner } from 'react-bootstrap';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { FiCpu, FiLock, FiMail, FiUser, FiArrowRight } from 'react-icons/fi';

const Register = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await register(name, email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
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
          <p className="text-secondary small">Join the Autonomous Problem Solving Network</p>
        </div>

        <Card className="card-modern border-0 shadow-lg p-4">
          <h5 className="fw-bold mb-3">Create Operator Account</h5>

          {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}

          <Form onSubmit={handleSubmit}>
            <Form.Group className="mb-3" controlId="name">
              <Form.Label className="small fw-semibold">Full Name</Form.Label>
              <div className="input-group">
                <span className="input-group-text bg-body border-end-0 text-secondary">
                  <FiUser size={16} />
                </span>
                <Form.Control
                  type="text"
                  placeholder="Kiruthick Raja"
                  className="border-start-0"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
            </Form.Group>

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
              <Form.Label className="small fw-semibold">Password</Form.Label>
              <div className="input-group">
                <span className="input-group-text bg-body border-end-0 text-secondary">
                  <FiLock size={16} />
                </span>
                <Form.Control
                  type="password"
                  placeholder="Minimum 6 characters"
                  className="border-start-0"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={6}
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
                  <Spinner size="sm" animation="border" /> Creating Account...
                </>
              ) : (
                <>
                  Create Account <FiArrowRight />
                </>
              )}
            </Button>
          </Form>

          <div className="border-top pt-3 mt-3 text-center small text-secondary">
            Already have an account?{' '}
            <Link to="/login" className="text-primary fw-semibold text-decoration-none">
              Sign In
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
};

export default Register;
