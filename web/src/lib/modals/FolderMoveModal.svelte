<script lang="ts">
  import { Button, FormModal, Text, toastManager } from '@immich/ui';
  import { mdiFolderMove } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    assetIds: string[];
    // every existing folder (real paths, as returned by /view/folder/unique-paths)
    folders: string[];
    onClose: (moved?: boolean) => void;
  };

  const { assetIds, folders, onClose }: Props = $props();

  const RECENT_KEY = 'folder-move-recent';
  const recent: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  // folders named like the per-user document folders are offered first
  const suggested = $derived([
    ...new Set([...recent, ...folders.filter((folder) => /\/(文件证件|证件|文件)$/.test(folder))]),
  ].slice(0, 8));

  let destination = $state(recent[0] ?? '');
  let busy = $state(false);

  const onSubmit = async () => {
    const target = destination.trim().replace(/\/+$/, '');
    if (!target || busy) {
      return;
    }
    busy = true;
    try {
      const response = await fetch('/api/view/folder/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetIds, destination: target }),
      });
      const body = await response.json();
      if (!response.ok) {
        toastManager.danger(body?.message ?? $t('errors.something_went_wrong'));
        return;
      }
      localStorage.setItem(RECENT_KEY, JSON.stringify([target, ...recent.filter((r) => r !== target)].slice(0, 5)));
      const skipped: { reason: string }[] = body.skipped ?? [];
      const reasons = [...new Set(skipped.map((s) => s.reason))].join('; ');
      toastManager.primary(
        $t('folder_move_result', { values: { moved: body.moved, skipped: skipped.length } }) +
          (reasons ? ` (${reasons})` : ''),
      );
      onClose(body.moved > 0);
    } finally {
      busy = false;
    }
  };
</script>

<FormModal
  size="medium"
  title={$t('folder_move_title', { values: { count: assetIds.length } })}
  submitText={$t('folder_move_submit')}
  icon={mdiFolderMove}
  onClose={() => onClose()}
  {onSubmit}
>
  <Text size="small" class="mb-3">{$t('folder_move_description')}</Text>
  <input
    class="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
    list="folder-move-options"
    placeholder="/data/library/admin/文件证件"
    bind:value={destination}
  />
  <datalist id="folder-move-options">
    {#each folders as folder (folder)}
      <option value={folder}></option>
    {/each}
  </datalist>
  {#if suggested.length > 0}
    <div class="mt-3 flex flex-wrap gap-2">
      {#each suggested as folder (folder)}
        <Button size="small" variant="outline" color="secondary" onclick={() => (destination = folder)}>{folder}</Button>
      {/each}
    </div>
  {/if}
</FormModal>
