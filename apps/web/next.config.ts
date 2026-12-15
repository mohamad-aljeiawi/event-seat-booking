import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

const config: NextConfig = {
  // A self-contained server for the Docker image, traced from the repository root.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@app/booking', '@app/contracts', '@app/i18n', '@app/live-client'],
};

export default config;
