import { BadRequestException, Injectable } from '@nestjs/common';
import { AssetResponseDto, mapAsset } from 'src/dtos/asset-response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { BaseService } from 'src/services/base.service.js';

// flat (include subfolders) view renders every asset at once; refuse big trees so the browser does not hang
export const FOLDER_FLAT_MAX_ASSETS = 2000;

@Injectable()
export class ViewService extends BaseService {
  getUniqueOriginalPaths(auth: AuthDto): Promise<string[]> {
    return this.viewRepository.getUniqueOriginalPaths(auth.user.id);
  }

  getFolderStats(auth: AuthDto): Promise<{ path: string; images: number; videos: number }[]> {
    return this.viewRepository.getFolderStats(auth.user.id);
  }

  async getAssetsByOriginalPath(
    auth: AuthDto,
    path: string,
    recursive = false,
    partial = false,
  ): Promise<AssetResponseDto[]> {
    const limit = recursive ? FOLDER_FLAT_MAX_ASSETS + 1 : undefined;
    const assets = await this.viewRepository.getAssetsByOriginalPath(auth.user.id, path, recursive, limit, partial);
    if (recursive && assets.length > FOLDER_FLAT_MAX_ASSETS) {
      throw new BadRequestException(`Folder has more than ${FOLDER_FLAT_MAX_ASSETS} assets including subfolders`);
    }
    return assets.map((asset) => mapAsset(asset, { auth }));
  }
}
