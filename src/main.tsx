import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './store/store';
import { App } from './App';
import { checkSessionThunk } from './store/authSlice';
import './index.css';

void store.dispatch(checkSessionThunk());

ReactDOM.createRoot(document.getElementById('root')!).render(
  React.createElement(React.StrictMode, null,
    React.createElement(Provider, { store: store } as any,
      React.createElement(App, null)
    )
  )
);
