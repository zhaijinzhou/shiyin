import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { MiniPlayerApp } from './MiniPlayerApp'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('缺少 #root 容器')

/** 同一个渲染入口承载主窗口与迷你播放器窗口（REQ-03-015）。 */
const isMiniWindow = new URLSearchParams(window.location.search).get('mini') === '1'

createRoot(container).render(
  <StrictMode>{isMiniWindow ? <MiniPlayerApp /> : <App />}</StrictMode>
)
