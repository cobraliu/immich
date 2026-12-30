<script lang="ts">
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import OnEvents from '#lib/components/OnEvents.svelte';
  import UserPageLayout, { headerId } from '#lib/components/layouts/UserPageLayout.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import GalleryViewer from '#lib/components/shared-components/gallery-viewer/GalleryViewer.svelte';
  import TreeBreadcrumbs from '#lib/components/shared-components/tree/TreeBreadcrumbs.svelte';
  import TreeItemThumbnails from '#lib/components/shared-components/tree/TreeItemThumbnails.svelte';
  import TreeItems from '#lib/components/shared-components/tree/TreeItems.svelte';
  import Sidebar from '#lib/components/sidebar/Sidebar.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import DeleteAssetsAction from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import SetVisibilityAction from '#lib/components/timeline/actions/SetVisibilityAction.svelte';
  import SkipLink from '#lib/elements/SkipLink.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import type { Viewport } from '#lib/managers/timeline-manager/types.ts';
  import { createPreloadedQuery, createQuery, queryClient } from '#lib/queries/client.ts';
  import { QueryKeys } from '#lib/queries/query-keys.ts';
  import {
    FOLDER_MONTH_GROUP_KEY,
    getFolderStatsQuery,
    getFolderTreeQuery,
    getUniqueOriginalPathsQuery,
    sumFolderStats,
    toMonthPath,
  } from '#lib/queries/view.query.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetBulkActions } from '#lib/services/asset.service.ts';
  import { isAssetViewerRoute } from '#lib/utils/navigation.ts';
  import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { joinPaths } from '#lib/utils/tree-utils.ts';
  import { ActionButton, CommandPaletteDefaultProvider, IconButton, Switch, Text, modalManager } from '@immich/ui';
  import { mdiDotsVertical, mdiFolder, mdiFolderHome, mdiFolderMove, mdiFolderOutline, mdiSelectAll } from '@mdi/js';
  import FolderMoveModal from '#lib/modals/FolderMoveModal.svelte';
  import { t } from 'svelte-i18n';
  import { afterNavigate, beforeNavigate, goto, refreshAll } from '$app/navigation';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const query = createPreloadedQuery(() => getFolderTreeQuery(data.monthGroup));
  const root = $derived(query.data);

  const statsQuery = createQuery(getFolderStatsQuery);
  // stats are keyed by real folder; re-key them by (virtual) tree path when months are shown
  const stats = $derived(
    statsQuery.data && data.monthGroup
      ? new Map([...statsQuery.data].map(([path, count]) => [toMonthPath(path), count]))
      : statsQuery.data,
  );
  const formatStats = (path: string) => {
    if (!stats) {
      return undefined;
    }
    const { images, videos } = sumFolderStats(stats, path);
    return $t('folder_stats', { values: { images: images.toLocaleString(), videos: videos.toLocaleString() } });
  };
  const currentStats = $derived(formatStats(data.tree.path));

  const viewport: Viewport = $state({ width: 0, height: 0 });
  let folderScrollContainer: HTMLElement | undefined = $state();
  let savedScrollTop = 0;

  // keep the flat (include subfolders) mode while navigating between folders
  const getLinkForPath = (path: string) => Route.folders({ path, flat: data.flat ? '1' : undefined });

  const setFlat = (flat: boolean) =>
    goto(Route.folders({ path: data.tree.path || undefined, flat: flat ? '1' : undefined }), { keepFocus: true });

  // switch the virtual month level, staying in the same folder
  const setMonthGroup = async (monthGroup: boolean) => {
    localStorage.setItem(FOLDER_MONTH_GROUP_KEY, monthGroup ? '1' : '0');
    const path = monthGroup ? toMonthPath(data.realPath) : data.realPath;
    await goto(Route.folders({ path: path || undefined, flat: data.flat ? '1' : undefined }), {
      keepFocus: true,
      invalidateAll: true,
    });
  };

  const getChildLink = (folderName: string) => getLinkForPath(joinPaths(data.tree.path, folderName));

  beforeNavigate(({ to, shallow, type }) => {
    if (shallow && type === 'goto') return;

    if (isAssetViewerRoute(to)) {
      savedScrollTop = folderScrollContainer?.scrollTop ?? 0;
    }
  });

  afterNavigate(({ from, shallow, type }) => {
    if (shallow && type === 'goto') return;

    assetMultiSelectManager.clear();

    if (isAssetViewerRoute(from) && folderScrollContainer) {
      folderScrollContainer.scrollTop = savedScrollTop;
    }
  });

  const triggerAssetUpdate = async () => {
    assetMultiSelectManager.clear();
    if (data.tree.path) {
      await queryClient.invalidateQueries({ queryKey: QueryKeys.folderAssets({ path: data.realPath }) });
    }
    await queryClient.invalidateQueries({ queryKey: QueryKeys.folderStats() });
    await refreshAll();
  };

  const handleSetVisibility = () => {
    void triggerAssetUpdate();
  };

  const handleMoveToFolder = async () => {
    const assetIds = assetMultiSelectManager.assets.map((asset) => asset.id);
    const folders = await queryClient.fetchQuery(getUniqueOriginalPathsQuery());
    const moved = await modalManager.show(FolderMoveModal, { assetIds, folders });
    if (moved) {
      await queryClient.invalidateQueries({ queryKey: QueryKeys.folderPaths() });
      await queryClient.invalidateQueries({ queryKey: QueryKeys.folderAssets({}) });
      await triggerAssetUpdate();
    }
  };

  const handleSelectAllAssets = () => {
    if (!data.pathAssets) {
      return;
    }

    assetMultiSelectManager.selectAssets(data.pathAssets.map((asset) => toTimelineAsset(asset)));
  };
</script>

<UserPageLayout title={data.meta.title}>
  {#snippet sidebar()}
    <Sidebar>
      <SkipLink target={`#${headerId}`} text={$t('skip_to_folders')} breakpoint="md" />
      <section>
        <Text class="mb-4 ps-4" size="small">{$t('explorer')}</Text>
        <div class="h-full">
          <TreeItems
            icons={{ default: mdiFolderOutline, active: mdiFolder }}
            tree={root}
            active={data.tree.path}
            getLink={getLinkForPath}
          />
        </div>
      </section>
    </Sidebar>
  {/snippet}

  <OnEvents
    onAssetsDelete={triggerAssetUpdate}
    onAssetsArchive={triggerAssetUpdate}
    onAssetsUnarchive={triggerAssetUpdate}
    onAssetsUpdate={triggerAssetUpdate}
  />

  <TreeBreadcrumbs node={data.tree} icon={mdiFolderHome} title={$t('folders')} getLink={getLinkForPath}>
    {#snippet trailing()}
      <label class="flex items-center gap-2 text-sm whitespace-nowrap" title={$t('folder_group_by_month_description')}>
        <span>{$t('folder_group_by_month')}</span>
        <Switch bind:checked={() => data.monthGroup, (checked) => void setMonthGroup(checked)} />
      </label>
      {#if data.tree.path}
        <label class="flex items-center gap-2 text-sm whitespace-nowrap" title={$t('folder_include_subfolders_description')}>
          <span>{$t('folder_include_subfolders')}{data.flat && data.pathAssets ? ` (${data.pathAssets.length})` : ''}</span>
          <Switch bind:checked={() => data.flat, (checked) => void setFlat(checked)} />
        </label>
        {#if data.flatRefused}
          <span class="text-sm text-danger whitespace-nowrap">{$t('folder_include_subfolders_too_many')}</span>
        {/if}
      {/if}
    {/snippet}
  </TreeBreadcrumbs>

  <section class="mt-2 h-[calc(100%-(--spacing(25)))] immich-scrollbar overflow-auto" bind:this={folderScrollContainer}>
    {#if currentStats}
      <p class="mb-2 ps-2 text-sm text-gray-600 dark:text-gray-300">
        {$t('folder_stats_total')}{currentStats}
      </p>
    {/if}
    <TreeItemThumbnails
      items={data.tree.children}
      icon={mdiFolder}
      href={getChildLink}
      caption={(item) => formatStats(item.path)}
    />

    <!-- Assets -->
    {#if data.pathAssets && data.pathAssets.length > 0}
      <div bind:clientHeight={viewport.height} bind:clientWidth={viewport.width} class="mt-2">
        <GalleryViewer
          assets={data.pathAssets}
          assetInteraction={assetMultiSelectManager}
          {viewport}
          showAssetName={true}
          pageHeaderOffset={54}
          onReload={triggerAssetUpdate}
        />
      </div>
    {/if}
  </section>
</UserPageLayout>

{#if assetMultiSelectManager.selectionActive}
  <div class="fixed inset-s-0 top-0 w-full">
    <AssetSelectControlBar>
      {const Actions = $derived(getAssetBulkActions($t))}
      <CommandPaletteDefaultProvider name={$t('assets')} actions={Object.values(Actions)} />
      <ActionButton action={Actions.CreateSharedLink} />
      <IconButton
        shape="round"
        color="secondary"
        variant="ghost"
        aria-label={$t('select_all')}
        icon={mdiSelectAll}
        onclick={handleSelectAllAssets}
      />
      <IconButton
        shape="round"
        color="secondary"
        variant="ghost"
        aria-label={$t('folder_move_submit')}
        title={$t('folder_move_submit')}
        icon={mdiFolderMove}
        onclick={() => void handleMoveToFolder()}
      />
      <ActionButton action={Actions.AddToAlbum} />
      <ActionButton action={Actions.Favorite} />
      <ActionButton action={Actions.Unfavorite} />

      <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
        <DownloadAction menuItem />
        <ActionMenuItem action={Actions.ChangeDate} />
        <ActionMenuItem action={Actions.ChangeDescription} />
        <ActionMenuItem action={Actions.ChangeLocation} />
        <ActionMenuItem action={Actions.Archive} />
        <ActionMenuItem action={Actions.Unarchive} />
        <SetVisibilityAction menuItem onVisibilitySet={handleSetVisibility} />
        <ActionMenuItem action={Actions.Tag} />
        <DeleteAssetsAction menuItem onAssetDelete={triggerAssetUpdate} onUndoDelete={triggerAssetUpdate} />
        <hr />

        <ActionMenuItem action={Actions.RegenerateThumbnailJob} />
        <ActionMenuItem action={Actions.RefreshMetadataJob} />
        <ActionMenuItem action={Actions.TranscodeVideoJob} />
        <ActionMenuItem action={Actions.ConvertToPlain} />
      </ButtonContextMenu>
    </AssetSelectControlBar>
  </div>
{/if}
