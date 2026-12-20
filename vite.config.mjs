import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { journalModelMiddleware } from './server/journalModel.mjs';
import { journalJobsMiddleware, startJournalJobs } from './server/journalJobs.mjs';
import { modelSettingsMiddleware } from './server/modelConnection.mjs';
import { topicKeywordsMiddleware } from './server/topicKeywords.mjs';
import { imageModelMiddleware } from './server/imageModel.mjs';
import { storyVisualJobsMiddleware, startStoryVisualJobs } from './server/storyVisualJobs.mjs';
import { generationSettingsMiddleware } from './server/generationSettings.mjs';

function registerModelEndpoints(server) {
  startJournalJobs();
  startStoryVisualJobs();
  server.middlewares.use(modelSettingsMiddleware);
  server.middlewares.use(generationSettingsMiddleware);
  server.middlewares.use(journalJobsMiddleware);
  server.middlewares.use(storyVisualJobsMiddleware);
  server.middlewares.use(journalModelMiddleware);
  server.middlewares.use(topicKeywordsMiddleware);
  server.middlewares.use(imageModelMiddleware);
  server.middlewares.use('/api', (_req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: '当前服务没有这个 API 接口。' }));
  });
}

export default defineConfig({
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
