import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetResponseDto } from 'src/dtos/asset-response.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { FolderMoveResult, ViewService } from 'src/services/view.service.js';

class FolderMoveDto extends createZodDto(
  z
    .object({
      assetIds: z.array(z.uuidv4()).min(1).max(5000).describe('Asset IDs'),
      destination: z.string().min(1).describe('Destination folder (absolute path as shown in the folder view)'),
    })
    .meta({ id: 'FolderMoveDto' }),
) {}

@ApiTags(ApiTag.Views)
@Controller('view')
export class ViewController {
  constructor(private service: ViewService) {}

  @Get('folder/unique-paths')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve unique paths',
    description: 'Retrieve a list of unique folder paths from asset original paths.',
    history: new HistoryBuilder().added('v1').beta('v1').stable('v2'),
  })
  getUniqueOriginalPaths(@Auth() auth: AuthDto): Promise<string[]> {
    return this.service.getUniqueOriginalPaths(auth);
  }

  @Get('folder/stats')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve folder statistics',
    description: 'Image and video counts per folder (direct children only).',
    history: new HistoryBuilder().added('v1').beta('v1'),
  })
  getFolderStats(@Auth() auth: AuthDto): Promise<{ path: string; images: number; videos: number }[]> {
    return this.service.getFolderStats(auth);
  }

  @Post('folder/move')
  @Authenticated({ permission: Permission.AssetUpdate })
  @Endpoint({
    summary: 'Move assets to a folder',
    description: 'Rename the original files of your own assets into another folder (upload folder or external library).',
    history: new HistoryBuilder().added('v1').beta('v1'),
  })
  moveToFolder(@Auth() auth: AuthDto, @Body() dto: FolderMoveDto): Promise<FolderMoveResult> {
    return this.service.moveToFolder(auth, dto.assetIds, dto.destination);
  }

  @Get('folder')
  @Authenticated({ permission: Permission.FolderRead })
  @Endpoint({
    summary: 'Retrieve assets by original path',
    description: 'Retrieve assets that are children of a specific folder.',
    history: new HistoryBuilder().added('v1').beta('v1').stable('v2'),
  })
  getAssetsByOriginalPath(
    @Auth() auth: AuthDto,
    @Query('path') path: string,
    @Query('recursive') recursive?: string,
    @Query('partial') partial?: string,
  ): Promise<AssetResponseDto[]> {
    return this.service.getAssetsByOriginalPath(auth, path, recursive === 'true', partial === 'true');
  }
}
