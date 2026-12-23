import {defineConfig,devices} from '@playwright/test';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';

mkdirSync('.cache',{recursive:true});
export default defineConfig({
  testDir:'./tests/e2e',
  timeout:120000,
  expect:{timeout:15000},
  workers:1,
  use:{actionTimeout:15000,navigationTimeout:35000,baseURL:process.env.FORMLINE_WEB_URL || 'http://127.0.0.1:5174',trace:'retain-on-failure',...devices['Desktop Chrome']},
  webServer:process.env.FORMLINE_USE_RUNNING_SERVERS ? undefined : [
    {
      command:JSON.stringify(resolve(process.platform === 'win32' ? 'apps/api/.venv/Scripts/python.exe' : 'apps/api/.venv/bin/python'))+
        ' -m uvicorn formline.main:app --app-dir apps/api --host 127.0.0.1 --port 8011 --no-access-log',
      url:'http://127.0.0.1:8011/health',
      env:{FORMLINE_ENVIRONMENT:'test',FORMLINE_DEMO:'true',FORMLINE_PAYMENT_PROVIDER:'mock',
        FORMLINE_DATABASE_URL:'sqlite:///.cache/e2e.sqlite3',FORMLINE_ALLOWED_ORIGINS:'http://127.0.0.1:5174'},
    },
    {command:'npm run dev -w @formline/web -- --port 5174 --strictPort',url:'http://127.0.0.1:5174',env:{API_PROXY:'http://127.0.0.1:8011'}},
  ],
});

