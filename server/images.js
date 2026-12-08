// only real png, jpg, gif and webp files are kept, found by their first bytes and not by the name they came with
const fileTypes = [
  { ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', test: (b) => b.toString('ascii', 0, 4) === 'GIF8' },
  { ext: 'webp', test: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];

// takes a base64 string, returns { data, ext } or null if it is not one of the picture types
export function readImage(base64) {
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const data = Buffer.from(base64, 'base64');
  const type = fileTypes.find((t) => t.test(data));
  return type ? { data, ext: type.ext } : null;
}
