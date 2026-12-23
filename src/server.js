import 'dotenv/config';
import dns from 'node:dns';
import http from 'node:http';
import app from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { attachRealtime } from './realtime.js';
import { startWorker } from './worker/eventWorker.js';

dns.setServers(['8.8.8.8', '1.1.1.1']);

const { MONGODB_URI, PORT = 5000 } = process.env;

if (!MONGODB_URI) {
  console.error('MONGODB_URI is not defined');
  process.exit(1);
}

const server = http.createServer(app);
const io = attachRealtime(server);
let worker = null;
let shuttingDown = false;

const shutdown = async (signal, code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  setTimeout(() => {
    console.error('Shutdown timed out, forcing exit');
    process.exit(1);
  }, 10000).unref();

  if (worker) await worker.stop();
  await new Promise((resolve) => io.close(resolve));
  await disconnectDB();
  process.exit(code);
};

['SIGINT', 'SIGTERM'].forEach((signal) => process.on(signal, () => shutdown(signal)));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  shutdown('unhandledRejection', 1);
});

const start = async () => {
  try {
    await connectDB(MONGODB_URI);
    server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
    worker = startWorker();
  } catch (error) {
    console.error(`Startup failed: ${error.message}`);
    process.exit(1);
  }
};

start();
