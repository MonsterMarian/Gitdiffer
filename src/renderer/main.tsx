import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/github-desktop-theme.css'
import { App } from './App'

ReactDOM.createRoot(document.getElementById('desktop-app-container')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
