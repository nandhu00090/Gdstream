import {MediaInfoProbes} from '../mediaInfoProbe';
import {mediaInfoKey} from '../mediaClassification';

it.each(['ZIP', 'RAR'])('shares a pending %s scan across Details consumers and reuses its result', async format => {
  const probes = new MediaInfoProbes<{bytes: number}>();
  const member = {archiveFormat: format, isZipEntry: true, name: 'episode.mkv', size: 1234, outerPath: '/a/' + format};
  const key = mediaInfoKey(member);
  let finish!: (result: {bytes: number}) => void;
  const native = jest.fn(() => new Promise<{bytes: number}>(resolve => { finish = resolve; }));
  const valid = (info: {bytes: number}) => info.bytes > 0;
  const first = probes.inspect(key, native, valid);
  const second = probes.inspect(key, native, valid);
  expect(second).toBe(first);
  await Promise.resolve();
  expect(native).toHaveBeenCalledTimes(1);
  finish({bytes: 1234});
  const info = await first;
  expect(await second).toBe(info);
  expect(await probes.inspect(key, native, valid)).toBe(info);
  const other = mediaInfoKey({...member, outerPath: '/b/' + format});
  await expect(probes.inspect(other, async () => ({bytes: 456}), valid)).resolves.toEqual({bytes: 456});
  expect(native).toHaveBeenCalledTimes(1);
});

it('releases failed and skipped probes so the entry can be inspected again', async () => {
  const probes = new MediaInfoProbes<string | null>();
  const scan = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null).mockResolvedValueOnce('info');
  const probe = () => probes.inspect('episode', scan, Boolean);
  await expect(Promise.all([probe(), probe()])).rejects.toThrow('offline');
  await expect(probe()).resolves.toBeNull();
  await expect(probe()).resolves.toBe('info');
  expect(scan).toHaveBeenCalledTimes(3);
});
