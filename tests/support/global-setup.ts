import { connectWorkers } from './workers.ts';

/**
 * The workers run for every test unless a file pauses them. A killed run's pause ends with its
 * lease; this also resumes them at once before the run and after it.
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
