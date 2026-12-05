import React from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';

const AppLayout = () => {
  return (
    <div className="app-container">
      <Sidebar />
      <div className="app-main">
        <Header />
        <main className="flex-grow-1 p-4 bg-body-tertiary">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default AppLayout;
