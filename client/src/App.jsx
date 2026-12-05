import React, { Suspense, lazy } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Spinner } from 'react-bootstrap';
import AppLayout from './layouts/AppLayout';
import ProtectedRoute from './routes/ProtectedRoute';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const ProblemSolver = lazy(() => import('./pages/ProblemSolver'));
const Executions = lazy(() => import('./pages/Executions'));
const ExecutionDetails = lazy(() => import('./pages/ExecutionDetails'));
const DocumentIntelligence = lazy(() => import('./pages/DocumentIntelligence'));
const AgentDirectory = lazy(() => import('./pages/AgentDirectory'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Workflows = lazy(() => import('./pages/Workflows'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Integrations = lazy(() => import('./pages/Integrations'));
const Settings = lazy(() => import('./pages/Settings'));
const NotFound = lazy(() => import('./pages/NotFound'));

function RouteLoadingFallback() {
  return (
    <div className="d-flex flex-column align-items-center justify-content-center py-5 my-5">
      <Spinner animation="border" variant="primary" />
      <span className="text-muted small mt-2">Loading workspace view...</span>
    </div>
  );
}

function App() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />

        {/* Protected App Routes */}
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/solve" element={<ProblemSolver />} />
          <Route path="/executions" element={<Executions />} />
          <Route path="/executions/:id" element={<ExecutionDetails />} />
          <Route path="/agents" element={<AgentDirectory />} />
          <Route path="/workflows" element={<Workflows />} />
          <Route path="/documents" element={<DocumentIntelligence />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/settings" element={<Settings />} />
        </Route>

        {/* 404 Fallback */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}

export default App;
