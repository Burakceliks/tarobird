// Run inside a fresh standalone package after installing its production dependencies.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { spawnNativeTerminal } from '../dist/src/hub/native-terminal.js';

const script = fileURLToPath(import.meta.url);
const windows = process.platform === 'win32';

async function start(command, args, env) {
  const terminal = await spawnNativeTerminal({
    command, args, label: command, cwd: process.cwd(), cols: 80, rows: 24, env,
  });
  assert(terminal, 'Standalone package failed to spawn a native PTY');
  let output = '';
  terminal.onData(data => { output += data; });
  const exit = new Promise(resolve => terminal.onExit(resolve));
  return { terminal, exit, output: () => output };
}

async function verifyNaturalExit() {
  const marker = 'tarobird-pty-ready';
  const shell = windows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh';
  const args = windows ? ['/d', '/q'] : ['-c', `test -t 0 && { printf %s ${marker}; exit 37; }`];
  const { terminal, exit, output } = await start(shell, args);
  if (windows) {
    terminal.resize(92, 27);
    // The typed command contains a caret, so only shell output contains the marker.
    terminal.write('echo tarobird-pty-rea^dy & echo tarobird-pty-stde^rr 1>&2 & exit /b 37\r');
  }
  assert.equal(await exit, 37, output());
  assert(output().includes(marker), output());
  assert(!/\[terminal\]|AttachConsole failed/.test(output()), output());
  if (windows) {
    assert(output().includes('tarobird-pty-stderr'), output());
    await terminal.kill();
  }
}

async function runTreeMember(member) {
  const socket = createConnection(process.env.TAROBIRD_PTY_SMOKE_PIPE);
  await once(socket, 'connect');
  socket.write(member + '\n');
  if (member === 'root') {
    const child = spawn(process.execPath, [script, '--tree-member', 'descendant'], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.unref();
    process.stdout.write('pty-tree-active\n');
  }
}

async function verifyExplicitClose() {
  const address = '\\\\.\\pipe\\tarobird-pty-smoke-' + randomUUID();
  const members = new Map();
  let ready;
  const bothConnected = new Promise(resolve => { ready = resolve; });
  const server = createServer(socket => {
    const closed = once(socket, 'close');
    socket.setEncoding('utf8');
    let label = '';
    socket.on('data', (chunk) => {
      label += chunk;
      if (!label.endsWith('\n')) return;
      members.set(label.trim(), closed);
      if (members.has('root') && members.has('descendant')) ready();
    });
  });
  server.listen(address);
  await once(server, 'listening');
  try {
    const shell = process.env.ComSpec || 'cmd.exe';
    const { terminal, exit, output } = await start(shell, ['/d', '/q'], { TAROBIRD_PTY_SMOKE_PIPE: address });
    terminal.write(`"${process.execPath}" "${script}" --tree-member root\r`);
    await bothConnected;
    const closed = terminal.kill();
    assert.equal(terminal.kill(), closed);
    await closed;
    assert.equal(await exit, 1, output());
    await Promise.all(members.values());
    assert(!/\[terminal\]|AttachConsole failed/.test(output()), output());

    const early = await start(shell, ['/d', '/q']);
    await Promise.all([early.terminal.kill(), early.terminal.kill()]);
    assert.equal(await early.exit, 1, early.output());
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function verifyStartupFallback() {
  const command = path.join(path.dirname(script), `missing-pty-shell-${randomUUID()}.exe`);
  const terminal = await spawnNativeTerminal({
    command, args: [], label: command, cwd: process.cwd(), cols: 80, rows: 24,
  });
  assert.equal(terminal, undefined, 'Failed native shell startup must leave fallback available');
}

async function verify() {
  if (!windows) {
    await verifyNaturalExit();
    return;
  }
  // Capture the expected launcher diagnostic from the deliberately invalid shell.
  execFileSync(process.execPath, [script, '--verify-startup-fallback'], { timeout: 4_000, windowsHide: true });
  const watched = ['MessagePort', 'PipeWrap', 'ProcessWrap'];
  const counts = () => watched.map(name => process.getActiveResourcesInfo().filter(kind => kind === name).length);
  const baseline = counts();
  for (let round = 0; round < 3; round += 1) {
    await verifyNaturalExit();
    await setImmediate();
    assert.deepEqual(counts(), baseline, 'Native terminal resources remained after natural exit');
  }
  const consoleProbe = await start(process.execPath, [script, '--verify-console-streams']);
  assert.equal(await consoleProbe.exit, 0, consoleProbe.output());
  assert(consoleProbe.output().includes('ConPTY 终端'), consoleProbe.output());
  await verifyExplicitClose();
  await setImmediate();
  assert.deepEqual(counts(), baseline, 'Native terminal resources remained after explicit close');
}

if (process.argv[2] === '--verify-console-streams') {
  assert(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY);
  process.stdout.write('ConPTY 终端');
} else if (process.argv[2] === '--tree-member') {
  await runTreeMember(process.argv[3]);
} else if (process.argv[2] === '--verify-startup-fallback') {
  await verifyStartupFallback();
} else if (process.argv[2] === '--verify-child') {
  await verify();
} else {
  // The verifier must leave the event loop on its own, including in a standalone npm install.
  execFileSync(process.execPath, [script, '--verify-child'], { stdio: 'inherit', timeout: 8_000, windowsHide: true });
  console.log('Standalone native PTY smoke check passed');
}
