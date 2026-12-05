import React from 'react';
import { Card } from 'react-bootstrap';

const MetricCard = ({ title, value, change, isPositive, icon: Icon, color = 'primary', subtitle }) => {
  return (
    <Card className="card-modern border-0 h-100 shadow-sm">
      <Card.Body className="p-3">
        <div className="d-flex align-items-center justify-content-between mb-3">
          <span className="text-secondary fw-semibold small text-uppercase tracking-wider">
            {title}
          </span>
          <div className={`metric-icon-box bg-${color} bg-opacity-10 text-${color}`}>
            {Icon && <Icon size={22} />}
          </div>
        </div>

        <div className="d-flex align-items-baseline gap-2 mb-1">
          <h2 className="mb-0 fw-bold">{value}</h2>
          {change && (
            <span className={`small fw-bold ${isPositive ? 'text-success' : 'text-danger'}`}>
              {isPositive ? '↑' : '↓'} {change}
            </span>
          )}
        </div>

        {subtitle && (
          <p className="text-secondary mb-0 small">{subtitle}</p>
        )}
      </Card.Body>
    </Card>
  );
};

export default MetricCard;
