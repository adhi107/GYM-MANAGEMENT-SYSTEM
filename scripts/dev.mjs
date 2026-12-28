import {spawn} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {loadEnvFile} from 'node:process';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..',import.meta.url));
const {apiRevision} = JSON.parse(readFileSync(resolve(root,'packages/shared-types/api-revision.json'),'utf8'));
const envPath = resolve(root,'.env');
if (existsSync(envPath)) loadEnvFile(envPath);

function portFrom(name,fallback) {
  const port = Number(process.env[name] || fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(name+' must be a valid port number.');
  return String(port);
}

const webPort = portFrom('FORMLINE_WEB_PORT',5173);
const apiPort = portFrom('FORMLINE_API_PORT',8000);
const externalApi = process.env.API_PROXY;
const target = new URL(externalApi || 'http://127.0.0.1:'+apiPort);
const processes = new Set();
let stopping = false;

function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of processes) child.kill();
}

function launch(name, executable, args, env, cwd = root) {
  const child = spawn(executable,args,{cwd,env,stdio:'inherit',windowsHide:true});
  processes.add(child);
  child.once('error',error => {
    console.error(name+' could not start. '+error.message);
    processes.delete(child);
    stop(1);
  });
  child.once('exit',code => {
    processes.delete(child);
    if (!stopping) {
      if (code !== 0) console.error(name+' exited with code '+code+'.');
      stop(code ?? 1);
    }
  });
}

async function apiHealth() {
  const url = new URL('/health',target);
  try {
    const response = await fetch(url,{signal:AbortSignal.timeout(1500)});
    if (!response.ok) return null;
    const health = await response.json();
    return health.status === 'ready' ? health : null;
  } catch {
    return null;
  }
}

process.on('SIGINT',() => stop(0));
process.on('SIGTERM',() => stop(0));
try {
  let health = await apiHealth();
  if (!health && !externalApi) {
    const env = {...process.env};
    if (!env.FORMLINE_ENVIRONMENT || env.FORMLINE_ENVIRONMENT === 'development') {
      env.FORMLINE_DEMO ??= 'true';
      env.FORMLINE_PAYMENT_PROVIDER ??= 'mock';
    }
    env.FORMLINE_ALLOWED_ORIGINS ??= 'http://127.0.0.1:'+webPort+',http://localhost:'+webPort;
    launch('API','uv',['run','--project','backend','--python','3.12','--locked','python','-m','uvicorn','formline.main:app',
      '--app-dir','backend','--host','127.0.0.1','--port',apiPort,'--reload','--reload-dir','backend/formline','--no-access-log'],env);
    for (let attempt = 0; attempt < 45 && !stopping && !health; attempt++) {
      await delay(1000);
      health = await apiHealth();
    }
  }
  if (!stopping) {
    if (!health) throw new Error('No healthy Formline API was found at '+target.origin+'.');
    if ((health.api_revision ?? 0) < apiRevision) {
      const nextStep = externalApi ? 'Update the API configured in API_PROXY.' : 'Stop its development terminal and run npm run dev again.';
      throw new Error('An older Formline API is running at '+target.origin+'. '+nextStep);
    }
    launch('Web',process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port',webPort,'--strictPort'],
      {...process.env,API_PROXY:target.origin},resolve(root,'frontend'));
  }
} catch (error) {
  console.error(error.message);
  stop(1);
}
