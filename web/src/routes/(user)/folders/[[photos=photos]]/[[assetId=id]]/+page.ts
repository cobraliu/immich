import { QueryParameter } from '#lib/constants.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getAssetsByOriginalPathQuery, getFolderTreeQuery } from '#lib/queries/view.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { AssetResponseDto } from '@immich/sdk';
import type { PageLoad } from './$types';

export const load = (async ({ url, fetch }) => {
  await authenticate(url);
  const [root, $t] = await Promise.all([queryClient.query(getFolderTreeQuery()), getFormatter()]);

  let tree = root;
  const path = url.searchParams.get(QueryParameter.PATH);
  if (path) {
    tree = tree.traverse(path);
  } else if (path === null) {
    queryClient.removeQueries({ queryKey: QueryKeys.folderAssets({}) });
  }

  // flat view: also show assets of all subfolders (not cached, so it is always fresh after deletes)
  const flat = url.searchParams.get('flat') === '1' && !!tree.path;
  let pathAssets: AssetResponseDto[] | null = null;
  if (flat) {
    const response = await fetch(`/api/view/folder?path=${encodeURIComponent(tree.path)}&recursive=true`);
    pathAssets = response.ok ? await response.json() : null;
  } else if (tree.hasAssets) {
    pathAssets = await queryClient.query(getAssetsByOriginalPathQuery(tree.path));
  }

  return {
    tree,
    pathAssets,
    flat,
    meta: {
      title: $t('folders'),
    },
  };
}) satisfies PageLoad;
