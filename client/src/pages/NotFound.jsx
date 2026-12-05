import React from 'react';
import { Container, Button } from 'react-bootstrap';
import { Link } from 'react-router-dom';

const NotFound = () => {
  return (
    <Container className="text-center py-5">
      <h1 className="display-1 fw-bold text-primary">404</h1>
      <h3 className="fw-bold mb-3">Page Not Found</h3>
      <p className="text-secondary mb-4">The console view you are looking for does not exist or has been moved.</p>
      <Link to="/dashboard" className="btn btn-primary px-4">
        Return to Dashboard
      </Link>
    </Container>
  );
};

export default NotFound;
