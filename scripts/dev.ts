import { spawn } from 'node:child_process'

// Runs the API and the app's dev server together until either stops.
const children = ['dev:server', 'dev:web'].map(script =>
  spawn('npm', ['run', script], { stdio: 'inherit' }),
)

const stop = () => children.forEach(child => child.kill())

process.on('SIGINT', stop).on('SIGTERM', stop)
children.forEach(child => child.on('exit', stop))
