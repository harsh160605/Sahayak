import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectMongoDB } from './config/db.js';
import timetableRoutes from './routes/timetableRoutes.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'smartattend-timetable-api' });
  });

  app.use('/api/timetable', timetableRoutes);
  return app;
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('index.js');
if (isDirectRun) {
  const PORT = Number(process.env.PORT || 5001);
  connectMongoDB()
    .then(() => {
      const app = createApp();
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`SmartAttend Timetable Express Server running on http://0.0.0.0:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to connect to MongoDB:', err.message);
      process.exit(1);
    });
}
