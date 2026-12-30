import { QueryKeys } from '#lib/queries/query-keys.ts';
import { TreeNode } from '#lib/utils/tree-utils.ts';
import { getAssetsByOriginalPath, getUniqueOriginalPaths } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

const toTree = (paths: string[]) => {
  const tree = TreeNode.fromPaths(paths);
  tree.collapse();
  return tree;
};

export const getUniqueOriginalPathsQuery = () =>
  queryOptions({
    queryKey: QueryKeys.folderPaths(),
    queryFn: ({ signal }) => getUniqueOriginalPaths({ signal }),
  });

export const getFolderTreeQuery = () =>
  queryOptions({
    ...getUniqueOriginalPathsQuery(),
    select: toTree,
  });

export const getAssetsByOriginalPathQuery = (path: string) =>
  queryOptions({
    queryKey: QueryKeys.folderAssets({ path }),
    queryFn: ({ signal }) => getAssetsByOriginalPath({ path }, { signal }),
  });

export type FolderStats = { images: number; videos: number };

// recursive image/video totals of a folder: sums every directory at or below `path` ('' = everything)
export const sumFolderStats = (stats: Map<string, FolderStats>, path: string): FolderStats => {
  const total = { images: 0, videos: 0 };
  const prefix = path.endsWith('/') ? path : `${path}/`;
  for (const [dir, count] of stats) {
    if (!path || dir === path || dir.startsWith(prefix)) {
      total.images += count.images;
      total.videos += count.videos;
    }
  }
  return total;
};

export const getFolderStatsQuery = () =>
  queryOptions({
    queryKey: QueryKeys.folderStats(),
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/view/folder/stats', { signal });
      const rows: ({ path: string } & FolderStats)[] = response.ok ? await response.json() : [];
      return new Map(rows.map(({ path, images, videos }) => [path, { images, videos }]));
    },
  });
