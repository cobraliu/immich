import { QueryParameter } from '#lib/constants.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import {
  fromMonthPath,
  getAssetsByOriginalPathQuery,
  getFolderTreeQuery,
  isFolderMonthGroup,
  isVirtualMonth,
} from '#lib/queries/view.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { AssetResponseDto } from '@immich/sdk';
import type { PageLoad } from './$types';

export const load = (async ({ url, fetch }) => {
  await authenticate(url);
  const monthGroup = isFolderMonthGroup();
  const [root, $t] = await Promise.all([queryClient.query(getFolderTreeQuery(monthGroup)), getFormatter()]);

  let tree = root;
  const path = url.searchParams.get(QueryParameter.PATH);
  if (path) {
    tree = tree.traverse(path);
  } else if (path === null) {
    queryClient.removeQueries({ queryKey: QueryKeys.folderAssets({}) });
  }

  // flat view: also show assets of all subfolders (not cached, so it is always fresh after deletes)
  // the server refuses folders with too many assets (FOLDER_FLAT_MAX_ASSETS); fall back to the normal view then
  // tree paths may contain virtual month folders; realPath is what the server knows
  const virtualMonth = monthGroup && isVirtualMonth(tree);
  const realPath = monthGroup ? fromMonthPath(tree.path) : tree.path;
  let flat = url.searchParams.get('flat') === '1' && !!tree.path;
  let flatRefused = false;
  let pathAssets: AssetResponseDto[] | null = null;
  if (flat) {
    const query = virtualMonth
      ? `path=${encodeURIComponent(realPath + '-')}&recursive=true&partial=true`
      : `path=${encodeURIComponent(realPath)}&recursive=true`;
    const response = await fetch(`/api/view/folder?${query}`);
    if (response.ok) {
      pathAssets = await response.json();
    } else {
      flat = false;
      flatRefused = true;
    }
  }
  if (!flat && tree.hasAssets) {
    pathAssets = await queryClient.query(getAssetsByOriginalPathQuery(realPath));
  }

  return {
    tree,
    pathAssets,
    flat,
    flatRefused,
    monthGroup,
    realPath,
    meta: {
      title: $t('folders'),
    },
  };
}) satisfies PageLoad;
