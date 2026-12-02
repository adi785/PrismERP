
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { renderBootstrapError } from './utils/bootstrapErrorView.js';

const rootElement = document.getElementById('root');

if (!rootElement) {
  console.error("Critical: Could not find root element to mount the ERP suite.");
} else {
  try {
    const root = createRoot(rootElement);
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
    console.log("PrismERP: Module system successfully mounted.");
  } catch (err) {
    console.error("PrismERP: Failed to initialize application tree:", err);
    renderBootstrapError(rootElement, () => window.location.reload());
  }
}
