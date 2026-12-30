import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { trim } from 'lodash-es';
import { InjectKysely } from 'nestjs-kysely';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import { AssetFileType, AssetVisibility } from 'src/enum.js';
import { DB } from 'src/schema/index.js';
import { asUuid, withExif } from 'src/utils/database.js';

// Folder view also lists assets of partners who share their library with the user (stock Immich: own assets only).
const withPartnerOwners = (eb: ExpressionBuilder<DB, 'asset'>, userId: string) =>
  eb.or([
    eb('asset.ownerId', '=', asUuid(userId)),
    eb(
      'asset.ownerId',
      'in',
      eb.selectFrom('partner').select('partner.sharedById').where('partner.sharedWithId', '=', asUuid(userId)),
    ),
  ]);

const escapeLikePattern = (value: string) => value.replaceAll(/[\\%_]/g, String.raw`\$&`);

export type FolderMoveAsset = {
  id: string;
  ownerId: string;
  originalPath: string;
  libraryId: string | null;
  livePhotoVideoId: string | null;
  fileSizeInByte: number | null;
};

export class ViewRepository {
  private moveLogReady?: Promise<void>;

  constructor(@InjectKysely() private db: Kysely<DB>) {}

  // log of folder moves (kept outside Immich's schema): pins moved files against the storage template and
  // lets the nightly disk mirror replay the renames on the second copy
  private ensureMoveLog() {
    this.moveLogReady ??= (async () => {
      await sql`create table if not exists "folder_move_log" ("id" bigserial primary key, "assetId" uuid not null,
        "oldPath" text not null, "newPath" text not null, "movedAt" timestamptz not null default now())`.execute(this.db);
      await sql`create index if not exists "folder_move_log_assetId_idx" on "folder_move_log" ("assetId")`.execute(this.db);
    })();
    return this.moveLogReady;
  }

  async isMovedByUser(assetId: string, originalPath: string) {
    await this.ensureMoveLog();
    const { rows } = await sql<{ newPath: string }>`select "newPath" from "folder_move_log" where "assetId" = ${assetId}
      order by "id" desc limit 1`.execute(this.db);
    return rows[0]?.newPath === originalPath;
  }

  getAssetsForMove(ids: string[]): Promise<FolderMoveAsset[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }
    return this.db
      .selectFrom('asset')
      .leftJoin('asset_exif', 'asset_exif.assetId', 'asset.id')
      .select([
        'asset.id',
        'asset.ownerId',
        'asset.originalPath',
        'asset.libraryId',
        'asset.livePhotoVideoId',
        'asset_exif.fileSizeInByte',
      ])
      .where('asset.id', 'in', ids)
      .where('asset.deletedAt', 'is', null)
      .execute();
  }

  async getSidecarPath(assetId: string) {
    const row = await this.db
      .selectFrom('asset_file')
      .select('path')
      .where('assetId', '=', asUuid(assetId))
      .where('type', '=', AssetFileType.Sidecar)
      .executeTakeFirst();
    return row?.path ?? null;
  }

  getLibraries() {
    return this.db.selectFrom('library').select(['id', 'ownerId', 'importPaths']).where('deletedAt', 'is', null).execute();
  }

  async isPathTaken(originalPath: string) {
    const row = await this.db.selectFrom('asset').select('id').where('originalPath', '=', originalPath).executeTakeFirst();
    return !!row;
  }

  async saveMove(
    asset: FolderMoveAsset,
    move: { newPath: string; libraryId: string | null; sidecar?: { oldPath: string; newPath: string } },
  ) {
    await this.ensureMoveLog();
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('asset')
        .set({ originalPath: move.newPath, libraryId: move.libraryId, isExternal: move.libraryId !== null })
        .where('id', '=', asset.id)
        .execute();
      if (move.sidecar) {
        await tx
          .updateTable('asset_file')
          .set({ path: move.sidecar.newPath })
          .where('assetId', '=', asset.id)
          .where('path', '=', move.sidecar.oldPath)
          .execute();
      }
      await sql`insert into "folder_move_log" ("assetId", "oldPath", "newPath")
        values (${asset.id}, ${asset.originalPath}, ${move.newPath})`.execute(tx);
    });
  }

  @GenerateSql({ params: [DummyValue.UUID] })
  async getUniqueOriginalPaths(userId: string) {
    const results = await this.db
      .selectFrom('asset')
      .select((eb) => eb.fn<string>('substring', ['asset.originalPath', eb.val('^(.*/)[^/]*$')]).as('directoryPath'))
      .distinct()
      .where((eb) => withPartnerOwners(eb, userId))
      .where('visibility', '=', AssetVisibility.Timeline)
      .where('deletedAt', 'is', null)
      .where('fileCreatedAt', 'is not', null)
      .where('fileModifiedAt', 'is not', null)
      .where('localDateTime', 'is not', null)
      .orderBy('directoryPath', 'asc')
      .execute();

    return results.map((row) => row.directoryPath.replaceAll(/\/$/g, ''));
  }

  // per-directory image/video counts (direct children only); the web sums them up for each folder subtree
  @GenerateSql({ params: [DummyValue.UUID] })
  async getFolderStats(userId: string) {
    const directory = sql<string>`regexp_replace("asset"."originalPath", '/[^/]*$', '')`;
    return this.db
      .selectFrom('asset')
      .select([
        directory.as('path'),
        sql<number>`count(*) filter (where "asset"."type" = 'IMAGE')::int`.as('images'),
        sql<number>`count(*) filter (where "asset"."type" = 'VIDEO')::int`.as('videos'),
      ])
      .where((eb) => withPartnerOwners(eb, userId))
      .where('visibility', '=', AssetVisibility.Timeline)
      .where('deletedAt', 'is', null)
      .where('fileCreatedAt', 'is not', null)
      .where('fileModifiedAt', 'is not', null)
      .where('localDateTime', 'is not', null)
      .groupBy(directory)
      .execute();
  }

  @GenerateSql({ params: [DummyValue.UUID, DummyValue.STRING] })
  async getAssetsByOriginalPath(
    userId: string,
    partialPath: string,
    recursive = false,
    limit?: number,
    partial = false,
  ) {
    const directory = trim(partialPath, '/');
    // partial (recursive only): match folders whose name starts with the last segment, e.g. ".../2026/2026-12-"
    const prefix = escapeLikePattern(directory ? (partial && recursive ? `/${directory}` : `/${directory}/`) : '/');

    return this.db
      .selectFrom('asset')
      .selectAll('asset')
      .$call(withExif)
      .where((eb) => withPartnerOwners(eb, userId))
      .where('visibility', '=', AssetVisibility.Timeline)
      .where('deletedAt', 'is', null)
      .where('fileCreatedAt', 'is not', null)
      .where('fileModifiedAt', 'is not', null)
      .where('localDateTime', 'is not', null)
      .where('originalPath', 'like', `${prefix}%`)
      // recursive: include assets of all subfolders (flat view), ordered by full path so subfolders stay grouped
      .$if(!recursive, (qb) =>
        qb
          .where('originalPath', 'not like', `${prefix}%/%`)
          .orderBy(
            (eb) => eb.fn('regexp_replace', ['asset.originalPath', eb.val('.*/(.+)'), eb.val(String.raw`\1`)]),
            'asc',
          ),
      )
      .$if(recursive, (qb) => qb.orderBy('asset.originalPath', 'asc'))
      .$if(limit !== undefined, (qb) => qb.limit(limit!))
      .execute();
  }
}
