/**
 * Convenience re-exports of the Better Auth mock state + handles for the staff
 * specs, so each test imports everything from one place.
 */
export { authState, resetAuthState, authApi, resetAuthApi, makeApiError, Role } from '../setup';

import { resetAuthState, resetAuthApi } from '../setup';

/** Reset all auth mock state + call history. Call in beforeEach. */
export const resetAllMocks = () => {
  resetAuthState();
  resetAuthApi();
};
