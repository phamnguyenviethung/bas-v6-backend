/** Explicit browser origins allowed to use the staff session cookie. */
export const trustedOrigins = [
  ...new Set(['http://localhost:5173', process.env.DASHBOARD_URL || 'http://localhost:5235'])
];
