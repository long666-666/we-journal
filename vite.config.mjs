import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { journalModelMiddleware } from './server/journalModel.mjs';
import { journalJobsMiddleware, startJournalJobs } from './server/journalJobs.mjs';
import { modelSettingsMiddleware } from './server/modelConnection.mjs';
import { topicKeywordsMiddleware } from './server/topicKeywords.mjs';
import { imageModelMiddleware } from './server/imageModel.mjs';
import { storyVisualJobsMiddleware, startStoryVisualJobs } from './server/storyVisualJobs.mjs';
import { generationSettingsMiddleware } from './server/generationSettings.mjs';
import { researchModelMiddleware } from './server/researchModel.mjs';
import { researchLiteratureMiddleware } from './server/researchLiterature.mjs';
import { portraitModelMiddleware } from './server/portraitModel.mjs';
import { wechatSourceMiddleware } from './server/wechatSource.mjs';
import { projectUpdateMiddleware } from './server/projectUpdate.mjs';
import { annualReportMiddleware } from './server/annualReport.mjs';

const packageVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

function registerModelEndpoints(server) {
  startJournalJobs();
  startStoryVisualJobs();
  server.middlewares.use(modelSettingsMiddleware);
  server.middlewares.use(generationSettingsMiddleware);
  server.middlewares.use(researchModelMiddleware);
  server.middlewares.use(annualReportMiddleware);
  server.middlewares.use(researchLiteratureMiddleware);
  server.middlewares.use(portraitModelMiddleware);
  server.middlewares.use(journalJobsMiddleware);
  server.middlewares.use(storyVisualJobsMiddleware);
  server.middlewares.use(journalModelMiddleware);
  server.middlewares.use(topicKeywordsMiddleware);
  server.middlewares.use(imageModelMiddleware);
  server.middlewares.use(wechatSourceMiddleware);
  server.middlewares.use(projectUpdateMiddleware);
  server.middlewares.use('/api', (_req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: '当前服务没有这个 API 接口。' }));
  });
}

export default defineConfig({
  // GitHub Pages project sites live under /<repository>/; local development keeps '/'.
  base: process.env.WEJOURNEY_BASE_PATH || '/',
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
  },
  // Revalidate the entry page after a rebuild, even on the same local port.
  preview: { headers: { 'Cache-Control': 'no-cache' } },
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.wejourney/**'],
    },
  },
  plugins: [
    react(),
    {
      name: 'wejourney-journal-model',
      configureServer: registerModelEndpoints,
      configurePreviewServer: registerModelEndpoints,
    },
  ],
});
