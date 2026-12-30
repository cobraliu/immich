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

// Optional virtual month level: ".../2026/2026-12-28" is shown as ".../2026/2026-12/2026-12-28".
// Files are not moved; paths are mapped back with fromMonthPath before asking the server.
export const FOLDER_MONTH_GROUP_KEY = 'folder-month-group';
export const isFolderMonthGroup = () => localStorage.getItem(FOLDER_MONTH_GROUP_KEY) === '1';
const DAY = /^(\d{4}-\d{2})-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

export const toMonthPath = (path: string) => {
  const out: string[] = [];
  for (const part of path.split('/')) {
    const month = DAY.exec(part)?.[1];
    if (month && out.at(-1) !== month) {
      out.push(month);
    }
    out.push(part);
  }
  return out.join('/');
};

export const fromMonthPath = (path: string) => {
  const parts = path.split('/');
  return parts.filter((part, i) => !(MONTH.test(part) && parts[i + 1]?.startsWith(`${part}-`) && DAY.test(parts[i + 1]))).join('/');
};

// a virtual month node: named YYYY-MM, no own assets, and every child is one of its day folders
export const isVirtualMonth = (node: TreeNode) =>
  MONTH.test(node.value.split('/').at(-1) ?? '') &&
  !node.hasAssets &&
  node.children.length > 0 &&
  node.children.every((child) => child.value.startsWith(`${node.value.split('/').at(-1)}-`));

const toMonthTree = (paths: string[]) => toTree(paths.map((path) => toMonthPath(path)));

export const getFolderTreeQuery = (monthGroup = false) =>
  queryOptions({
    ...getUniqueOriginalPathsQuery(),
    select: monthGroup ? toMonthTree : toTree,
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
