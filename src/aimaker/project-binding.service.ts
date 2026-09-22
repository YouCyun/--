import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { promises as fs } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { Project, ProjectVersion } from '../database/entities';
import { AiMakerDataInfoResponse, AiMakerProxyService } from './aimaker-proxy.service';
import { CreatePlatformProjectBindingDto } from './dto/create-platform-project-binding.dto';

@Injectable()
export class ProjectBindingService {
  constructor(
    @Optional() @InjectRepository(Project)
    private readonly projectRepo: Repository<Project> | undefined,
    @Optional() @InjectRepository(ProjectVersion)
    private readonly projectVersionRepo: Repository<ProjectVersion> | undefined,
    private readonly aiMakerProxyService: AiMakerProxyService,
  ) {}

  private ensureDatabaseReady(): void {
    if (!this.projectRepo || !this.projectVersionRepo) {
      throw new InternalServerErrorException('Database repositories are not available');
    }
  }

  async createProjectAndBinding(
    dto: CreatePlatformProjectBindingDto,
    sessionToken: string,
  ): Promise<{
    projectId: number;
    bindingId: number;
    aimakerProjectId: number;
    aimakerVersionId: number;
    classCount: number;
    classDataFilename: string;
  }> {
    this.ensureDatabaseReady();

    const aimakerProjects = await this.aiMakerProxyService.getProjects(
      { page: 1, limit: 100, taskType: 'Object Detection' },
      sessionToken,
    );
    const targetProject = aimakerProjects.find((p) => p.id === dto.aimakerProjectId);
    if (!targetProject) {
      throw new NotFoundException(`AIMaker project ${dto.aimakerProjectId} not found`);
    }

    const versions = await this.aiMakerProxyService.getVersionsByProject(
      dto.aimakerProjectId,
      sessionToken,
    );
    const targetVersion = versions.find((v) => v.id === dto.aimakerVersionId);
    if (!targetVersion) {
      throw new NotFoundException(`AIMaker version ${dto.aimakerVersionId} not found`);
    }

    const project = await this.projectRepo!.save(
      this.projectRepo!.create({
        name: dto.platformProjectName,
        aimakerUserId: dto.aimakerUserId,
        aimakerProjectId: dto.aimakerProjectId,
        aimakerProjectName: dto.aimakerProjectName,
      }),
    );

    const savedVersion = await this.projectVersionRepo!.save(
      this.projectVersionRepo!.create({
        aimakerVersionId: dto.aimakerVersionId,
        aimakerVersionNumber: dto.aimakerVersionNumber,
        classData: null,
        stepData: null,
        flowData: {},
        project,
      }),
    );

    const dataInfo = await this.aiMakerProxyService.getDataInfoByVersion(
      dto.aimakerVersionId,
      sessionToken,
    );
    const classDataFilename = await this.persistClassData(savedVersion, dataInfo);
    const classCount = Object.keys(dataInfo.classDistribution ?? {}).length;

    return {
      projectId: project.id,
      bindingId: savedVersion.id,
      aimakerProjectId: targetProject.id,
      aimakerVersionId: targetVersion.id,
      classCount,
      classDataFilename,
    };
  }

  async getVersionClasses(
    versionId: number,
    sessionToken: string,
  ): Promise<{
    statusCode: 200;
    data: { classes: string[]; filename: string };
  }> {
    this.ensureDatabaseReady();

    const version = await this.projectVersionRepo!.findOne({
      where: { aimakerVersionId: versionId },
      order: { createdAt: 'DESC' },
    });
    if (!version) {
      throw new NotFoundException(`ProjectVersion ${versionId} not found`);
    }

    const dataInfo = await this.aiMakerProxyService.getDataInfoByVersion(
      version.aimakerVersionId,
      sessionToken,
    );
    const filename = await this.persistClassData(version, dataInfo);

    return {
      statusCode: 200,
      data: {
        classes: Object.keys(dataInfo.classDistribution ?? {}),
        filename,
      },
    };
  }

  private async persistClassData(
    version: ProjectVersion,
    dataInfo: AiMakerDataInfoResponse,
  ): Promise<string> {
    const uploadDirectory = join(process.cwd(), 'uploads');
    await fs.mkdir(uploadDirectory, { recursive: true });

    const filename = `${randomUUID()}.json`;
    await fs.writeFile(
      join(uploadDirectory, filename),
      JSON.stringify(dataInfo, null, 2),
      'utf8',
    );

    version.classData = dataInfo;
    version.classDataFilename = filename;
    await this.projectVersionRepo!.save(version);

    return filename;
  }

  async listProjectsByUser(userId: number): Promise<
    Array<{
      id: number;
      name: string;
      aimakerUserId: number;
      aimakerProjectId: number;
      aimakerProjectName?: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>
  > {
    this.ensureDatabaseReady();

    return this.projectRepo!.find({
      where: { aimakerUserId: userId },
      order: { createdAt: 'DESC' },
      select: ['id', 'name', 'aimakerUserId', 'aimakerProjectId', 'aimakerProjectName', 'createdAt', 'updatedAt'],
    });
  }

  async getVersionsByProjectId(projectId: number): Promise<
    Array<{
      id: number;
      aimakerVersionId: number;
      aimakerVersionNumber?: number | null;
      classDataFilename?: string | null;
      classData: Record<string, any> | null;
      stepData: Record<string, any> | null;
      flowData: Record<string, any>;
      createdAt: Date;
      updatedAt: Date;
    }>
  > {
    this.ensureDatabaseReady();

    return this.projectVersionRepo!.find({
      where: { project: { id: projectId } },
      order: { createdAt: 'DESC' },
      select: ['id', 'aimakerVersionId', 'aimakerVersionNumber', 'classDataFilename', 'classData', 'stepData', 'flowData', 'createdAt', 'updatedAt'],
    });
  }

  async updateVersionFlow(versionId: number, flowData: Record<string, any>): Promise<ProjectVersion> {
    this.ensureDatabaseReady();

    const version = await this.projectVersionRepo!.findOne({ where: { id: versionId } });
    if (!version) {
      throw new NotFoundException(`ProjectVersion ${versionId} not found`);
    }

    version.flowData = flowData;
    return this.projectVersionRepo!.save(version);
  }

  async updateVersionClassData(versionId: number, data: Record<string, any>): Promise<ProjectVersion> {
    this.ensureDatabaseReady();

    const version = await this.projectVersionRepo!.findOne({ where: { id: versionId } });
    if (!version) {
      throw new NotFoundException(`ProjectVersion ${versionId} not found`);
    }

    version.classData = data;
    return this.projectVersionRepo!.save(version);
  }

  async updateVersionStepData(versionId: number, data: Record<string, any>): Promise<ProjectVersion> {
    this.ensureDatabaseReady();

    const version = await this.projectVersionRepo!.findOne({ where: { id: versionId } });
    if (!version) {
      throw new NotFoundException(`ProjectVersion ${versionId} not found`);
    }

    version.stepData = data;
    return this.projectVersionRepo!.save(version);
  }
}
