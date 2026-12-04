import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const targets = process.argv.slice(2);
const apps = targets.length ? targets : ['today', 'quadrant', 'book', 'rooms', 'users', 'roles', 'audit', 'settings', 'calendar', 'lab'];

console.log('▶ 构建共享 React 运行时 vendor.js');
execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], {
  cwd: here,
  env: { ...process.env, MF_APP: 'vendor' },
  stdio: 'inherit',
});

for (const app of apps) {
  const entry = join(here, 'src/apps', app, 'index.jsx');
  if (!existsSync(entry)) {
    console.log(`- 跳过 ${app}（还没有入口文件）`);
    continue;
  }
  console.log(`▶ 构建微应用 ${app}`);
  execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], {
    cwd: here,
    env: { ...process.env, MF_APP: app },
    stdio: 'inherit',
  });
}
console.log('构建完成');
