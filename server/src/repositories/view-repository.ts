import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { trim } from 'lodash-es';
import { InjectKysely } from 'nestjs-kysely';
import { DummyValue, GenerateSql } from 'src/decorators.js';
import { AssetVisibility } from 'src/enum.js';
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

export class ViewRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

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
