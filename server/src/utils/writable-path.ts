/**
 * IMMICH_PLAIN_PHOTO_WRITE_MAP="/photos=/photos-rw,/data/library=/photos-rw/手机上传" maps library mounts to
 * writable ones. Mapping every library onto one mount also lets folder moves use an atomic rename.
 */
export const getWritablePath = (originalPath: string) => {
  for (const pair of (process.env.IMMICH_PLAIN_PHOTO_WRITE_MAP || '').split(',')) {
    const [from, to] = pair.split('=').map((value) => value?.trim().replace(/\/+$/, ''));
    if (from && to && (originalPath === from || originalPath.startsWith(`${from}/`))) {
      return to + originalPath.slice(from.length);
    }
  }
  return originalPath;
};
