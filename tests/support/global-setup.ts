import { connectWorkers } from './workers.ts';

/**
 * The workers run for every test unless a file pauses them. Resume them before the run and after
 * it, so a run stopped half-way never leaves the stack's workers paused.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const resume = async () => {
    const workers = connectWorkers();
    try {
      await workers.resume();
    } finally {
      await workers.close();
    }
  };
  await resume();
  return resume;
}
