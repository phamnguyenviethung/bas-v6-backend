/**
 * Convenience re-exports of the preload mock state + handles, so individual
 * specs import everything from one place.
 */
export {
  dbState,
  resetDbState,
  cloudinaryState,
  resetCloudinaryState,
  apiSignRequest,
  apiResource,
  apiDeleteResources,
  apiUploadStream,
  cloudinaryConfig,
  loggerMock
} from '../setup';

import { mock } from 'bun:test';
import {
  apiSignRequest,
  apiResource,
  apiDeleteResources,
  apiUploadStream,
  loggerMock,
  resetDbState,
  resetCloudinaryState
} from '../setup';

/** Reset all mock state + call history. Call in beforeEach. */
export const resetAllMocks = () => {
  resetDbState();
  resetCloudinaryState();
  apiSignRequest.mockClear();
  apiResource.mockClear();
  apiDeleteResources.mockClear();
  apiUploadStream.mockClear();
  loggerMock.info.mockClear();
  loggerMock.warn.mockClear();
  loggerMock.error.mockClear();
  mock.clearAllMocks();
};

/** Build a Cloudinary resource() payload for a verified asset. */
export const makeResource = (over: Partial<Record<string, unknown>> = {}) => ({
  public_id: 'pid',
  secure_url: 'https://cdn/pid.jpg',
  format: 'jpg',
  width: 100,
  height: 100,
  bytes: 1000,
  duration: undefined,
  ...over
});
