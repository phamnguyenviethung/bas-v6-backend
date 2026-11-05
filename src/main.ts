import app from './app';
import logger from './configs/logger.config';
import { startClassificationRuntime } from './jobs/confession-classification';
const runtime = startClassificationRuntime();
app.onStop(() => runtime.close()).listen(process.env.PORT || 3344);
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await app.stop();
  process.exit(0);
}
process.once('SIGTERM', () => {
  void shutdown();
});
process.once('SIGINT', () => {
  void shutdown();
});
logger.info(`Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
