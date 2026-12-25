import { Module } from '@nestjs/common'
import { InterviewEngineModule } from '../../simulator/interview-engine/interview-engine.module'
import { PrismaModule } from '../../prisma/prisma.module'
import { CheckpointsModule } from '../../simulator/checkpoints/checkpoints.module'
import { SqlRunnerModule } from '../../simulator/sql-runner/sql-runner.module'
import { LtiStoreModule } from '../lti-store.module'
import { LtiCheckpointService } from './lti-checkpoint.service'
import { LtiPlayService } from './lti-play.service'
import { LtiToolController } from './lti-tool.controller'
import { LtiToolService } from './lti-tool.service'
import { PlatformRegistryService } from './platform-registry.service'
import { PlatformsController } from './platforms.controller'
import { ToolRegistrationController } from './registration.controller'
import { ToolRegistrationService } from './registration.service'
import { StandalonePlayController } from './standalone-play.controller'

/** Interview Differently as an LTI 1.3 tool (#63). */
@Module({
  imports: [
    PrismaModule,
    LtiStoreModule,
    InterviewEngineModule,
    SqlRunnerModule,
    CheckpointsModule,
  ],
  controllers: [
    LtiToolController,
    ToolRegistrationController,
    PlatformsController,
    StandalonePlayController,
  ],
  providers: [
    LtiToolService,
    LtiPlayService,
    LtiCheckpointService,
    PlatformRegistryService,
    ToolRegistrationService,
  ],
})
export class LtiToolModule {}
