import { WebSocketServer } from 'ws';
import { spawn } from 'child_process';
import path from 'path';
import os from 'os';

const PORT = Number(process.env.THEMAG_AGENT_PORT || 4477);
// Optional shared secret. Set THEMAG_AGENT_TOKEN here and VITE_LOCAL_AGENT_TOKEN
// in the web app to require a token on every connection.
const TOKEN = process.env.THEMAG_AGENT_TOKEN || '';

const ALLOWED_ORIGINS = [
  'https://themag.dev',
  'https://stackblitz.io'
];

// The dev server picks a free port, so allow any localhost port.
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function requestToken(req) {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    return url.searchParams.get('token') || '';
  } catch {
    return '';
  }
}

function isAllowed(info) {
  if (TOKEN && requestToken(info.req) !== TOKEN) {
    return false;
  }
  const origin = info.origin;
  // Browsers always send Origin on a WebSocket handshake.
  // A missing Origin means a non-browser client, which we do not trust.
  if (!origin) {
    return false;
  }
  return LOCAL_ORIGIN.test(origin) || ALLOWED_ORIGINS.includes(origin);
}

const wss = new WebSocketServer({
  port: PORT,
  verifyClient: (info, cb) => {
    if (isAllowed(info)) {
      cb(true);
    } else {
      console.warn(`[Security] Blocked connection attempt from origin: ${info.origin || '(none)'}`);
      cb(false, 403, 'Forbidden');
    }
  }
});

console.log(`TheMAG.dev local agent listening on ws://localhost:${PORT}`);
if (TOKEN) {
  console.log('Token required: clients must connect with ?token=<THEMAG_AGENT_TOKEN>');
}

wss.on('connection', (ws) => {
  let cwd = process.cwd();
  let currentProcess = null;

  const send = (payload) => ws.send(JSON.stringify(payload));

  send({ type: 'ready', cwd });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'run') {
      const command = String(msg.command || '').trim();
      if (!command) return;

      if (command === 'pwd') {
        send({ type: 'output', data: `\r\n${cwd}\r\n` });
        return;
      }

      if (command === 'clear') {
        send({ type: 'output', data: '' });
        return;
      }

      if (command === 'cd' || command.startsWith('cd ')) {
        const target = command === 'cd' ? os.homedir() : command.slice(3).trim();
        const next = target.startsWith('~')
          ? path.join(os.homedir(), target.slice(1))
          : path.resolve(cwd, target);
        cwd = next;
        send({ type: 'cwd', cwd });
        return;
      }

      if (currentProcess) {
        currentProcess.kill();
        currentProcess = null;
      }

      currentProcess = spawn(command, {
        shell: true,
        cwd,
        env: process.env,
      });

      currentProcess.stdout.on('data', (data) => {
        send({ type: 'output', data: data.toString() });
      });

      currentProcess.stderr.on('data', (data) => {
        send({ type: 'output', data: data.toString() });
      });

      currentProcess.on('close', (code) => {
        send({ type: 'exit', code });
        currentProcess = null;
      });
    }

    if (msg.type === 'input' && currentProcess?.stdin) {
      currentProcess.stdin.write(String(msg.data || ''));
    }

    if (msg.type === 'kill' && currentProcess) {
      currentProcess.kill();
      currentProcess = null;
    }
  });
});
