import { describe, test, expect, beforeEach } from 'bun:test';
import { signUpload, verifyAndFetchAsset, deleteAssets, uploadAsset, UPLOAD_FOLDER } from '@/lib/cloudinary';
import {
  apiSignRequest,
  apiResource,
  apiDeleteResources,
  apiUploadStream,
  cloudinaryState,
  loggerMock,
  resetAllMocks,
  makeResource
} from './_mocks';

beforeEach(resetAllMocks);

describe('signUpload', () => {
  test('returns signed params and signs { timestamp, folder }', () => {
    cloudinaryState.signature = 'signed-abc';
    const before = Math.round(Date.now() / 1000);

    const out = signUpload();

    expect(out.signature).toBe('signed-abc');
    expect(out.apiKey).toBe('test-key');
    expect(out.cloudName).toBe('test-cloud');
    expect(out.folder).toBe(UPLOAD_FOLDER);
    expect(out.timestamp).toBeGreaterThanOrEqual(before);

    const [params, secret] = apiSignRequest.mock.calls[0]!;
    expect(params).toEqual({ timestamp: out.timestamp, folder: UPLOAD_FOLDER });
    expect(secret).toBe('test-secret');
  });
});

describe('verifyAndFetchAsset', () => {
  test('maps an image resource', async () => {
    cloudinaryState.resources['pid'] = makeResource();

    const asset = await verifyAndFetchAsset('pid', 'image');

    expect(asset).toEqual({
      publicId: 'pid',
      type: 'image',
      url: 'https://cdn/pid.jpg',
      format: 'jpg',
      width: 100,
      height: 100,
      bytes: 1000,
      duration: null
    });
    // image → resource_type image
    expect(apiResource.mock.calls[0]![1]).toEqual({ resource_type: 'image' });
  });

  test('rounds video duration and uses resource_type video', async () => {
    cloudinaryState.resources['vid'] = makeResource({
      public_id: 'vid',
      secure_url: 'https://cdn/vid.mp4',
      format: 'mp4',
      duration: 12.6
    });

    const asset = await verifyAndFetchAsset('vid', 'video');

    expect(asset?.duration).toBe(13);
    expect(asset?.type).toBe('video');
    expect(apiResource.mock.calls[0]![1]).toEqual({ resource_type: 'video' });
  });

  test('maps nullish optional fields to null', async () => {
    cloudinaryState.resources['bare'] = {
      public_id: 'bare',
      secure_url: 'https://cdn/bare',
      format: undefined,
      width: undefined,
      height: undefined,
      bytes: undefined,
      duration: undefined
    };

    const asset = await verifyAndFetchAsset('bare', 'image');

    expect(asset).toMatchObject({
      format: null,
      width: null,
      height: null,
      bytes: null,
      duration: null
    });
  });

  test('returns null and warns when the SDK throws', async () => {
    const asset = await verifyAndFetchAsset('missing', 'image');

    expect(asset).toBeNull();
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
  });
});

describe('uploadAsset', () => {
  test('uploads an image with the confession folder and image resource_type', async () => {
    cloudinaryState.uploadResponses = [
      makeResource({
        public_id: 'confessions/img',
        secure_url: 'https://cdn/img.jpg',
        bytes: 3
      })
    ];

    const asset = await uploadAsset(new File(['abc'], 'img.jpg', { type: 'image/jpeg' }));

    expect(asset).toMatchObject({
      publicId: 'confessions/img',
      type: 'image',
      url: 'https://cdn/img.jpg',
      bytes: 3
    });
    expect(apiUploadStream.mock.calls[0]![0]).toEqual({ folder: UPLOAD_FOLDER, resource_type: 'image' });
  });

  test('uploads a video and rounds duration', async () => {
    cloudinaryState.uploadResponses = [
      makeResource({
        public_id: 'confessions/vid',
        secure_url: 'https://cdn/vid.mp4',
        format: 'mp4',
        duration: 12.6
      })
    ];

    const asset = await uploadAsset(new File(['abc'], 'vid.mp4', { type: 'video/mp4' }));

    expect(asset).toMatchObject({
      publicId: 'confessions/vid',
      type: 'video',
      duration: 13
    });
    expect(apiUploadStream.mock.calls[0]![0]).toEqual({ folder: UPLOAD_FOLDER, resource_type: 'video' });
  });

  test('rejects unsupported MIME types before calling Cloudinary', async () => {
    await expect(uploadAsset(new File(['abc'], 'note.txt', { type: 'text/plain' }))).rejects.toThrow(
      'Unsupported media type'
    );
    expect(apiUploadStream).not.toHaveBeenCalled();
  });

  test('rejects when Cloudinary upload_stream fails', async () => {
    cloudinaryState.uploadError = new Error('upload failed');

    await expect(uploadAsset(new File(['abc'], 'img.jpg', { type: 'image/jpeg' }))).rejects.toThrow('upload failed');
  });

  test('maps nullish upload metadata to null', async () => {
    cloudinaryState.uploadResponses = [
      {
        public_id: 'bare',
        secure_url: 'https://cdn/bare',
        format: undefined,
        width: undefined,
        height: undefined,
        bytes: undefined,
        duration: undefined
      }
    ];

    const asset = await uploadAsset(new File(['abc'], 'bare.jpg', { type: 'image/jpeg' }));

    expect(asset).toMatchObject({
      format: null,
      width: null,
      height: null,
      bytes: null,
      duration: null
    });
  });
});

describe('deleteAssets', () => {
  test('no-ops on empty input', async () => {
    await deleteAssets([]);
    expect(apiDeleteResources).not.toHaveBeenCalled();
  });

  test('groups by resource_type into separate calls', async () => {
    await deleteAssets([
      { publicId: 'a', type: 'image' },
      { publicId: 'b', type: 'video' },
      { publicId: 'c', type: 'image' }
    ]);

    expect(apiDeleteResources).toHaveBeenCalledTimes(2);
    const calls = apiDeleteResources.mock.calls;
    const byType = Object.fromEntries(calls.map((c) => [c[1].resource_type, c[0]]));
    expect(byType.image).toEqual(['a', 'c']);
    expect(byType.video).toEqual(['b']);
  });

  test('swallows SDK rejection (best-effort) and warns', async () => {
    cloudinaryState.deleteRejects = true;

    await deleteAssets([{ publicId: 'a', type: 'image' }]);

    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
  });
});
