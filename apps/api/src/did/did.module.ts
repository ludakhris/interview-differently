import { Module } from '@nestjs/common'
import { DidController } from './did.controller'
import { DidService } from './did.service'
import { LtiStoreModule } from '../lti/lti-store.module'

@Module({
  imports: [LtiStoreModule],
  controllers: [DidController],
  providers: [DidService],
  exports: [DidService],
})
export class DidModule {}
