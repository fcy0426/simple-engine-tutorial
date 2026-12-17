import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

// One-off deployment: create the tutorial repo purely through the GitHub REST API,
// using the GitHub account already signed in to GitHub Desktop (via Git Credential Manager).
// The token is kept in memory and never printed.

const OWNER = 'fcy0426';
const REPO = 'simple-engine-tutorial';
const DESCRIPTION = 'SimpleEngine 工程教程（中文）— SIGGRAPH 2026 Vulkan 教程的工程化补充';
const PAGES_URL = 'https://' + OWNER + '.github.io/' + REPO + '/';
const REPO_URL = 'https://github.com/' + OWNER + '/' + REPO;
const ROOT = process.cwd();
const TUT = path.join(ROOT, 'tutorial-site');

function getToken() {
  const env = { ...process.env, HOME: os.homedir(), USERPROFILE: os.homedir(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', env, timeout: 30000 });
  if (r.status !== 0) throw new Error('git credential fill failed (is GitHub Desktop signed in?)');
  const map = {};
  for (const line of String(r.stdout || '').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) map[line.slice(0, i)] = line.slice(i + 1);
  }
  if (!map.password) throw new Error('no GitHub token in credential manager');
  return { username: map.username, token: map.password };
}

const { username, token } = getToken();
if (username.toLowerCase() !== OWNER) throw new Error('Credential belongs to ' + username + ', not ' + OWNER);

const headers = {
  Authorization: 'Bearer ' + token,
  'User-Agent': OWNER + '-tutorial-deploy',
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, endpoint, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch('https://api.github.com' + endpoint, {
        method,
        headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
    } catch (err) {
      if (attempt < 2) { await sleep(2000); continue; }
      throw new Error(method + ' ' + endpoint + ' network error: ' + err.message);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    return { status: res.status, data };
  }
}

function fail(msg, res) {
  const detail = res && res.data ? (typeof res.data === 'string' ? res.data : (res.data.message || JSON.stringify(res.data))) : '';
  throw new Error(msg + (res ? ' (HTTP ' + res.status + ': ' + detail.slice(0, 500) + ')' : ''));
}

async function readTutorialFiles() {
  const files = {};
  const skipDirs = new Set(['site', '_shots', '_chrome-profile', 'node_modules']);
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !entry.name.endsWith('.zip')) {
        const rel = path.relative(ROOT, full).split(path.sep).join('/');
        files[rel] = await fs.readFile(full, 'utf8');
      }
    }
  }
  await walk(TUT);
  return files;
}

async function main() {
  console.log('== SimpleEngine tutorial deployment ==');
  console.log('Account:', username, '| target repo:', OWNER + '/' + REPO);

  let repo = await api('GET', '/repos/' + OWNER + '/' + REPO);
  if (repo.status === 404) {
    repo = await api('POST', '/user/repos', {
      name: REPO,
      description: DESCRIPTION,
      homepage: PAGES_URL,
      private: false,
      has_issues: true,
      has_projects: false,
      has_wiki: false,
      auto_init: false,
      allow_squash_merge: true,
      allow_merge_commit: false,
      allow_rebase_merge: false,
      delete_branch_on_merge: true,
    });
    if (repo.status !== 201) fail('create repo failed', repo);
    console.log('Created repository:', repo.data.html_url);
  } else if (repo.status === 200) {
    console.log('Repository already exists:', repo.data.html_url, '| size', repo.data.size, '| default branch', repo.data.default_branch);
    // Existing content is allowed: this script is the deploy tool for this specific repo.
    console.log('Will add a new commit on top of the existing content.');
  } else fail('lookup repo failed', repo);

  const repoPath = '/repos/' + OWNER + '/' + REPO;
  let pagesEnabled = false;
  const enable = await api('POST', repoPath + '/pages', { build_type: 'workflow' });
  if (enable.status === 201 || enable.status === 204) { pagesEnabled = true; console.log('GitHub Pages enabled (source: GitHub Actions).'); }
  else if (enable.status === 409) { pagesEnabled = true; console.log('GitHub Pages already enabled.'); }
  else console.log('Enable Pages before push returned HTTP', enable.status, '- will retry after push.');

  const files = await readTutorialFiles();
  const BT = String.fromCharCode(96);
  const fence = BT + BT + BT;
  const topReadme = [
    '# SimpleEngine 工程教程',
    '',
    '**在线阅读：[https://fcy0426.github.io/simple-engine-tutorial/](https://fcy0426.github.io/simple-engine-tutorial/)**',
    '',
    '面向 [Vulkan SIGGRAPH 2026 课程](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 的工程化补充教程。以 SimpleEngine 当前源码为准，讲解官方课程较少覆盖的工程问题：双渲染路径、PBR 材质扩展、SSAO、后处理、Ray Query / GI、粒子、角色与物理、UI 输入、编辑器、地形与诊断。',
    '',
    '- 全站 **18 篇中文教程**，含 SSAO、GGX 与输入路由三个浏览器内互动实验；',
    '- 纯静态站点：搜索索引、主题切换和实验都在浏览器里运行；',
    '- 由 GitHub Pages 托管，**不需要个人电脑保持开机**；每次推送 @@main@@ 都会自动重建并发布。',
    '',
    '## 仓库结构',
    '',
    fence + 'text',
    'tutorial-site/          教程源文件、生成器与示例',
    '  content/              18 篇 Markdown 源文件',
    '  assets/               CSS、前端脚本、互动实验',
    '  build.mjs             零依赖静态站点生成器',
    '  check.mjs             一致性检查（Frontmatter / 源码坐标 / 断链 / 锚点）',
    '  dev.mjs               本地自动重建 + 浏览器自动刷新',
    '  README.md             编辑、扩展与部署说明',
    '.github/workflows/pages.yml   GitHub Pages 自动发布工作流',
    fence,
    '',
    '## 本地预览',
    '',
    fence + 'powershell',
    'node tutorial-site/dev.mjs',
    '# http://127.0.0.1:4173/',
    fence,
    '',
    '## 修改与更新',
    '',
    '改 @@tutorial-site/content/@@ 里的 Markdown 并保存；本地开发模式下页面会自动重建刷新。提交并推送到 @@main@@ 后，GitHub Actions 会自动运行构建和检查并更新线上站点。',
    '',
    '- 更新速查：[tutorial-site/README.md](tutorial-site/README.md)',
    '- 公开上线/部署说明：[tutorial-site/DEPLOY.md](tutorial-site/DEPLOY.md)',
    '',
    '> 该站点为 Vulkan 官方教程的社区补充项目，不是 Khronos 官方文档。教程中若有与源码不一致之处，以 SimpleEngine 项目当前源码为准。',
    '',
  ].join('\n').replaceAll('@@', BT);
  const rootGitignore = ['tutorial-site/site/', 'tutorial-site/_shots/', 'tutorial-site/_chrome-profile/', 'tutorial-site/simpleengine-tutorial-site.zip', ''].join('\n');
  files['README.md'] = topReadme;
  files['.gitignore'] = rootGitignore;
  files['.github/workflows/pages.yml'] = await fs.readFile(path.join(TUT, 'deploy', 'pages.yml'), 'utf8');

  // An empty repository rejects the Git Data API blob endpoint ("Git Repository is empty").
  // Bootstrap it with one ordinary Contents API commit first, then create the full tree.
  const headCheck = await api('GET', repoPath + '/git/ref/heads/main');
  let parentSha = null;
  let branchExisted = false;
  if (headCheck.status === 200) {
    branchExisted = true;
    parentSha = headCheck.data.object.sha;
    console.log('Existing main HEAD:', parentSha.slice(0, 10));
  } else {
    const bootstrap = await api('PUT', repoPath + '/contents/README.md', {
      message: 'Initialize repository',
      content: Buffer.from(topReadme, 'utf8').toString('base64'),
      branch: 'main',
    });
    if (bootstrap.status !== 201) fail('bootstrap commit failed', bootstrap);
    parentSha = bootstrap.data.commit.sha;
    console.log('Initialized empty repository:', parentSha.slice(0, 10));
  }

  console.log('Uploading', Object.keys(files).length, 'files...');
  const tree = [];
  for (const [filePath, content] of Object.entries(files)) {
    const blob = await api('POST', repoPath + '/git/blobs', { content: Buffer.from(content, 'utf8').toString('base64'), encoding: 'base64' });
    if (blob.status !== 201) fail('create blob failed for ' + filePath, blob);
    tree.push({ path: filePath, mode: '100644', type: 'blob', sha: blob.data.sha });
  }
  const treeRes = await api('POST', repoPath + '/git/trees', { tree });
  if (treeRes.status !== 201) fail('create tree failed', treeRes);
  const commitRes = await api('POST', repoPath + '/git/commits', { message: 'Deploy SimpleEngine tutorial site', tree: treeRes.data.sha, parents: parentSha ? [parentSha] : [] });
  if (commitRes.status !== 201) fail('create commit failed', commitRes);
  const refRes = branchExisted
    ? await api('PATCH', repoPath + '/git/refs/heads/main', { sha: commitRes.data.sha, force: false })
    : await api('POST', repoPath + '/git/refs', { ref: 'refs/heads/main', sha: commitRes.data.sha });
  if (!(branchExisted ? refRes.status === 200 : refRes.status === 201)) fail(branchExisted ? 'update main branch failed' : 'create main branch failed', refRes);
  console.log('Pushed initial commit:', commitRes.data.sha.slice(0, 10));

  if (repo.data && repo.data.default_branch && repo.data.default_branch !== 'main') {
    const def = await api('PATCH', repoPath, { default_branch: 'main' });
    console.log('Set default branch to main:', def.status);
  }

  if (!pagesEnabled) {
    const enable2 = await api('POST', repoPath + '/pages', { build_type: 'workflow' });
    if (enable2.status === 201 || enable2.status === 204) { pagesEnabled = true; console.log('GitHub Pages enabled after push (source: GitHub Actions).'); }
    else if (enable2.status === 409) { pagesEnabled = true; console.log('GitHub Pages already enabled.'); }
    else console.log('Pages enable response:', enable2.status, enable2.data && enable2.data.message);
  }

  let runs = [];
  let run = null;
  for (let i = 0; i < 24; i++) {
    const list = await api('GET', repoPath + '/actions/runs?per_page=20');
    runs = (list.data && list.data.workflow_runs) || [];
    run = runs.find((r) => (r.path === '.github/workflows/pages.yml' || r.name === 'Deploy tutorial to GitHub Pages') && r.status !== 'completed') || runs.find((r) => r.path === '.github/workflows/pages.yml');
    if (run) break;
    await sleep(2500);
  }
  if (!run) {
    console.log('No workflow run found yet; dispatching workflow_dispatch...');
    const dispatch = await api('POST', repoPath + '/actions/workflows/pages.yml/dispatches', { ref: 'main' });
    if (dispatch.status !== 204) fail('workflow dispatch failed', dispatch);
    for (let i = 0; i < 20 && !run; i++) {
      await sleep(3000);
      const list = await api('GET', repoPath + '/actions/runs?per_page=20');
      runs = (list.data && list.data.workflow_runs) || [];
      run = runs.find((r) => r.path === '.github/workflows/pages.yml');
    }
  }
  if (!run) throw new Error('No Actions run appeared for pages.yml');
  console.log('Actions run:', run.html_url);

  for (let i = 0; i < 60; i++) {
    const current = await api('GET', repoPath + '/actions/runs/' + run.id);
    if (current.status !== 200) fail('poll run failed', current);
    const r = current.data;
    console.log('Run status:', r.status, r.conclusion || '');
    if (r.status === 'completed') { run = r; break; }
    await sleep(5000);
  }
  if (run.status !== 'completed') throw new Error('Actions run did not complete in time; see ' + run.html_url);
  if (run.conclusion !== 'success') {
    const jobs = await api('GET', repoPath + '/actions/runs/' + run.id + '/jobs');
    for (const job of (jobs.data.jobs || [])) {
      console.log('Job', job.name, job.status, job.conclusion);
      for (const step of (job.steps || [])) {
        if (step.conclusion === 'failure') console.log('  FAILED STEP:', step.name);
      }
    }
    throw new Error('Actions run failed: ' + run.html_url);
  }

  let pagesInfo = null;
  for (let i = 0; i < 30; i++) {
    const res = await api('GET', repoPath + '/pages');
    if (res.status === 200) { pagesInfo = res.data; break; }
    await sleep(4000);
  }
  console.log('Pages info:', pagesInfo ? pagesInfo.html_url : '(not available yet)');
  let publicOk = false;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(PAGES_URL, { signal: AbortSignal.timeout(15000) });
      if (res.status === 200) {
        const html = await res.text();
        publicOk = html.includes('SimpleEngine') && html.includes('Vulkan');
        console.log('Public URL:', res.status, '| bytes', html.length, '| expected content', publicOk);
        if (publicOk) break;
      }
    } catch (e) { /* Pages may still be propagating */ }
    await sleep(4000);
  }
  await api('PATCH', repoPath, { homepage: PAGES_URL, description: DESCRIPTION });
  console.log('\nDONE');
  console.log('Repository:', REPO_URL);
  console.log('Live site :', PAGES_URL);
  console.log('Public check:', publicOk ? 'passed' : 'not confirmed yet (Pages may need another minute)');
  if (!publicOk) process.exitCode = 2;
}
main().catch((err) => { console.error('DEPLOY FAILED:', err.message); process.exit(1); });
