import React, { useState } from 'react';
import { Check, Copy, GitBranch, Terminal, ExternalLink } from 'lucide-react';

const WORKFLOW_YAML = `name: Deploy to GitHub Pages

on:
  push:
    branches:
      - main
      - master
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: 'pages'
  cancel-in-progress: true

jobs:
  build_and_deploy:
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'

      - name: Install dependencies
        run: npm install

      - name: Build static web application
        run: npm run build

      - name: Configure GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload build artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: './dist'

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4`;

export const GithubDeployGuide: React.FC = () => {
  const [copied, setCopied] = useState(false);

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(WORKFLOW_YAML);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            GitHub Pages &amp; Actions 자동 배포 설정
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            이 프로젝트에는 <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">.github/workflows/deploy.yml</code>과 상대 경로(<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">base: './'</code>) 설정이 이미 내장되어 있습니다.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCopyYaml}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
              <span>워크플로우 복사됨</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>deploy.yml 코드 복사</span>
            </>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <GitBranch className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>01. GitHub 저장소에 코드 푸시</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            내 GitHub 계정으로 새 리포지토리를 만들고 이 프로젝트 코드를 <code className="font-mono">main</code> 브랜치에 푸시합니다.
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <ExternalLink className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>02. Pages 소스를 GitHub Actions로 변경</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            리포지토리의 <strong>Settings → Pages → Build and deployment</strong> 항목에서 Source를 <strong>GitHub Actions</strong>로 선택합니다.
          </p>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>03. 약 40초 후 개인 URL 접속</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Actions 탭에서 빌드가 완료되면 <code className="font-mono">https://아이디.github.io/저장소명/</code> 주소로 어디서나 접속해 사용할 수 있습니다.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono">.github/workflows/deploy.yml</span>
          <span>Node 20 · Vite Static Build</span>
        </div>
        <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto leading-relaxed border border-slate-800">
          <code>{WORKFLOW_YAML}</code>
        </pre>
      </div>
    </section>
  );
};
