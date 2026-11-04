/** Browser origins allowed to use the staff session cookie. */
const dashboardOrigin = process.env.DASHBOARD_URL?.replace(/\/+$/, '');

export const trustedOrigins = [
  ...new Set([
    'http://localhost:5173',
    dashboardOrigin || 'http://localhost:5235',
    'https://basconfession.net',
    'https://*.basconfession.net'
  ])
];

/** Keep CORS and Better Auth's trusted-origin check aligned for BAS domains. */
export const corsOrigins = [
  ...trustedOrigins.filter((origin) => !origin.includes('*')),
  /^https:\/\/(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)*basconfession\.net$/i
];
