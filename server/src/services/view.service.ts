import { BadRequestException, Injectable } from '@nestjs/common';
import { trimEnd } from 'lodash-es';
import { access, mkdir, rename } from 'node:fs/promises';
import { basename, dirname, extname, posix } from 'node:path';
import { ASSET_VISIBILITY_DEPENDENT_PATHS } from 'src/constants.js';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetResponseDto, mapAsset } from 'src/dtos/asset-response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { StorageFolder } from 'src/enum.js';
import { FolderMoveAsset } from 'src/repositories/view-repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import { getWritablePath } from 'src/utils/writable-path.js';

export type FolderMoveResult = { moved: number; skipped: { id: string; reason: string }[] };

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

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

  /**
   * Move the user's own assets (with their live photo video and sidecar) into another folder by renaming the files.
   * Allowed targets: the user's upload folder (/data/library/<label or id>/...) or one of the user's external
   * libraries. Asset ids, albums, faces etc. stay; the asset switches between upload and external library as needed.
   */
  async moveToFolder(auth: AuthDto, assetIds: string[], destination: string): Promise<FolderMoveResult> {
    const target = await this.resolveMoveTarget(auth, destination);
    const result: FolderMoveResult = { moved: 0, skipped: [] };
    await mkdir(getWritablePath(target.path), { recursive: true });

    const assets = await this.viewRepository.getAssetsForMove([...new Set(assetIds)]);
    const motionIds = assets.map((asset) => asset.livePhotoVideoId).filter((id): id is string => !!id);
    const motions = new Map((await this.viewRepository.getAssetsForMove(motionIds)).map((asset) => [asset.id, asset]));
    const found = new Set(assets.map((asset) => asset.id));
    for (const id of assetIds) {
      if (!found.has(id)) {
        result.skipped.push({ id, reason: 'not found' });
      }
    }

    for (const asset of assets) {
      if (asset.ownerId !== auth.user.id) {
        result.skipped.push({ id: asset.id, reason: 'not owner' });
        continue;
      }
      if (dirname(asset.originalPath) === target.path) {
        result.skipped.push({ id: asset.id, reason: 'already in folder' });
        continue;
      }
      try {
        const newPath = await this.moveOne(asset, target);
        result.moved++;
        // the motion part follows the still when it sits next to it (not for extracted Android motion videos)
        const motion = asset.livePhotoVideoId ? motions.get(asset.livePhotoVideoId) : undefined;
        if (motion && motion.ownerId === asset.ownerId && dirname(motion.originalPath) === dirname(asset.originalPath)) {
          const stem = basename(newPath, extname(newPath));
          await this.moveOne(motion, target, `${stem}${extname(motion.originalPath)}`);
        }
      } catch (error) {
        this.logger.error(`Folder move failed for ${asset.id} (${asset.originalPath}): ${error}`);
        result.skipped.push({ id: asset.id, reason: `${error}` });
      }
    }

    if (result.moved > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [Resource.assets(), ...ASSET_VISIBILITY_DEPENDENT_PATHS],
      });
    }
    this.logger.log(`Moved ${result.moved} assets to ${target.path}, skipped ${result.skipped.length}`);
    return result;
  }

  private async resolveMoveTarget(auth: AuthDto, destination: string) {
    const path = trimEnd(posix.normalize(`/${destination}`), '/');
    const uploadRoot = StorageCore.getBaseFolder(StorageFolder.Library);
    if (path.startsWith(`${uploadRoot}/`)) {
      const user = await this.userRepository.get(auth.user.id, {});
      const top = path.slice(uploadRoot.length + 1).split('/')[0];
      if (!user || (top !== user.id && top !== user.storageLabel)) {
        throw new BadRequestException('You can only move into your own upload folder');
      }
      return { path, libraryId: null };
    }

    // the upload folder may also be visible inside an external library (e.g. /photos/手机上传): refuse that alias
    const writable = getWritablePath(path);
    if (writable === getWritablePath(uploadRoot) || writable.startsWith(`${getWritablePath(uploadRoot)}/`)) {
      throw new BadRequestException(`Use the ${uploadRoot} path for upload folders`);
    }
    const libraries = await this.viewRepository.getLibraries();
    const library = libraries.find(
      (library) =>
        library.ownerId === auth.user.id &&
        library.importPaths.some((importPath) => {
          const root = trimEnd(importPath, '/');
          return path === root || path.startsWith(`${root}/`);
        }),
    );
    if (!library) {
      throw new BadRequestException('Destination must be in your upload folder or one of your external libraries');
    }
    return { path, libraryId: library.id };
  }

  private async moveOne(asset: FolderMoveAsset, target: { path: string; libraryId: string | null }, name?: string) {
    const fileName = name ?? basename(asset.originalPath);
    const extension = extname(fileName);
    const stem = basename(fileName, extension);
    let newPath = posix.join(target.path, fileName);
    for (let i = 1; (await exists(getWritablePath(newPath))) || (await this.viewRepository.isPathTaken(newPath)); i++) {
      newPath = posix.join(target.path, `${stem} (${i})${extension}`);
    }

    await rename(getWritablePath(asset.originalPath), getWritablePath(newPath));

    let sidecar: { oldPath: string; newPath: string } | undefined;
    const sidecarPath = await this.viewRepository.getSidecarPath(asset.id);
    if (sidecarPath && (await exists(getWritablePath(sidecarPath)))) {
      const sidecarNew = sidecarPath.startsWith(asset.originalPath)
        ? newPath + sidecarPath.slice(asset.originalPath.length)
        : posix.join(target.path, `${basename(newPath, extname(newPath))}.xmp`);
      if (!(await exists(getWritablePath(sidecarNew)))) {
        await rename(getWritablePath(sidecarPath), getWritablePath(sidecarNew));
        sidecar = { oldPath: sidecarPath, newPath: sidecarNew };
      }
    }

    await this.viewRepository.saveMove(asset, { newPath, libraryId: target.libraryId, sidecar });

    // upload-library files count towards the user's storage usage, external ones do not
    const size = asset.fileSizeInByte ?? 0;
    if (size && (asset.libraryId === null) !== (target.libraryId === null)) {
      await this.userRepository.updateUsage(asset.ownerId, target.libraryId === null ? size : -size);
    }
    return newPath;
  }
}
