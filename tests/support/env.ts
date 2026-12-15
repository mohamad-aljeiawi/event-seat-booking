/** Where the services `docker compose up` started are reached from this machine. */
export const env = {
  apiUrl: process.env.API_URL ?? 'http://localhost:8080',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://booking:booking@localhost:55432/booking',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:56379',
};
