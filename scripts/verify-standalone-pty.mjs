// Run inside a fresh standalone package after installing its production dependencies.
import pty from 'node-pty';

const marker = 'tarobird-pty-ready';
const windows = process.platform === 'win32';
const command = windows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh';
const args = windows ? ['/d', '/c', `echo ${marker}`] : ['-c', `test -t 0 && printf %s ${marker}`];
const terminal = pty.spawn(command, args, { cwd: process.cwd(), env: process.env, cols: 80, rows: 24 });
let output = '';
terminal.onData(data => { output += data; });
const watchdog = setTimeout(() => {
  console.error('Standalone PTY smoke check timed out');
  try { terminal.kill(); } finally { process.exit(1); }
}, 5000);
try {
  const { exitCode } = await new Promise(resolve => terminal.onExit(resolve));
  if (exitCode !== 0 || !output.includes(marker)) throw new Error('Standalone package failed to spawn a working native PTY');
  console.log('Standalone native PTY smoke check passed');
} finally {
  clearTimeout(watchdog);
}
