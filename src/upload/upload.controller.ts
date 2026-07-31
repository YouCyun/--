import { BadRequestException, Controller, Post, UploadedFile, UseInterceptors, Delete, Param, NotFoundException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { extname, join } from 'path';
import { existsSync, mkdirSync, promises as fsPromises } from 'fs';
import { randomUUID } from 'crypto';
import type { Express } from 'express';

@ApiTags('Upload (上傳)')
@Controller('upload')
export class UploadController {
  @Post('image')
  @ApiOperation({ summary: '上傳單張圖片' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
      required: ['file'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const uploadPath = './uploads';
          if (!existsSync(uploadPath)) {
            mkdirSync(uploadPath, { recursive: true });
          }
          cb(null, uploadPath);
        },
        filename: (_req, file, cb) => {
          const extension = extname(file.originalname).toLowerCase();
          const newFilename = `${randomUUID()}${extension}`;
          cb(null, newFilename);
        },
      }),
      fileFilter: (_req, file, cb) => {
        const allowedMimeTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif'];
        if (!allowedMimeTypes.includes(file.mimetype)) {
          return cb(new BadRequestException('只允許上傳 jpg, jpeg, png, gif 格式的圖片'), false);
        }
        return cb(null, true);
      },
      limits: {
        fileSize: 5 * 1024 * 1024,
      },
    }),
  )
  uploadImage(@UploadedFile() file: any) {
    if (!file) {
      throw new BadRequestException('請上傳圖片檔案');
    }

    return {
      statusCode: 200,
      message: '圖片上傳成功',
      data: {
        originalName: file.originalname,
        fileName: file.filename,
        size: file.size,
        url: `/uploads/${file.filename}`,
      },
    };
  }

  @Delete('image/:filename')
  @ApiOperation({ summary: '刪除指定圖片' })
  async deleteImage(@Param('filename') filename: string) {
    const filePath = join(process.cwd(), 'uploads', filename);

    try {
      await fsPromises.unlink(filePath);
      return {
        statusCode: 200,
        message: '圖片刪除成功',
      };
    } catch (error) {
      throw new NotFoundException('找不到該圖片或圖片已被刪除');
    }
  }
}
