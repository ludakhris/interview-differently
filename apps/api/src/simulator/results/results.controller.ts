import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  HttpCode,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ResultsService } from './results.service'
import { ClerkService } from '../../auth/clerk.service'
import { assertOwnerOrAdmin, type AuthedRequest } from '../../auth/owner'
import { DAY_S, LTI_STORE, enforceLimit, type LtiStore } from '../../lti/lti-store'
import { AuthenticatedOrLtiGuard, type LtiRequest } from '../../lti/tool/lti-session.guard'

type Req = AuthedRequest & Pick<LtiRequest, 'lti'>

const WRITES_PER_MINUTE = 20
/** AI feedback a learner may have written in a day (a result's feedback is written once, then read back). */
const AI_FEEDBACK_PER_DAY = 100

/**
 * Simulation results. Every route needs a signed-in user; reads are own-or-admin (#27). Results are
 * written only by the server-graded plays (LtiPlayService, standalone or launched), never from a score
 * the browser sends. An LTI session (#63) is limited by the guard to its own scenario and, here,
 * to its own results.
 */
@Controller('results')
@UseGuards(AuthenticatedOrLtiGuard)
export class ResultsController {
  constructor(
    private readonly resultsService: ResultsService,
    private readonly clerk: ClerkService,
    @Inject(LTI_STORE) private readonly store: LtiStore
  ) {}

  /** Every caller (signed in or launched) may post at most 20 a minute per route; 429 over that. */
  private limit(req: Req, scope: string) {
    return enforceLimit(this.store, scope, req.userId, WRITES_PER_MINUTE, 60)
  }

  /**
   * Records the start of a traditional simulation play. Analytics counts
   * these as the denominator for completion rate.
   */
  @Post('attempts')
  @HttpCode(201)
  async createAttempt(@Req() req: Req, @Body() body: { scenarioId: string; track: string }) {
    await this.limit(req, 'results-attempt')
    return this.resultsService.createAttempt({
      userId: req.userId,
      scenarioId: body.scenarioId,
      track: body.track,
    })
  }

  @Get('profile/:userId')
  async getProfile(@Req() req: AuthedRequest, @Param('userId') userId: string) {
    await assertOwnerOrAdmin(this.clerk, req, userId)
    return this.resultsService.getProfile(userId)
  }

  @Get(':id')
  async getById(@Req() req: Req, @Param('id') id: string) {
    try {
      const result = await this.resultsService.getById(id)
      if (req.lti) {
        if (result.userId !== req.userId || result.scenarioId !== req.lti.ref)
          throw new ForbiddenException('Not authorised to access this record')
      } else await assertOwnerOrAdmin(this.clerk, req, result.userId)
      return result
    } catch (err) {
      if (err instanceof HttpException) throw err
      throw new HttpException('Failed to fetch result', HttpStatus.INTERNAL_SERVER_ERROR)
    }
  }

  @Get(':id/ai-feedback')
  async getAiFeedback(@Req() req: AuthedRequest, @Param('id') id: string) {
    const result = await this.resultsService.getById(id)
    await assertOwnerOrAdmin(this.clerk, req, result.userId)
    // only writing the feedback costs an AI call; reading it back does not count
    if (!result.aiFeedback)
      await enforceLimit(this.store, 'ai-feedback', req.userId, AI_FEEDBACK_PER_DAY, DAY_S)
    try {
      return await this.resultsService.getOrGenerateAiFeedback(id)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('not found')) {
        throw new HttpException(message, HttpStatus.NOT_FOUND)
      }
      throw new HttpException('AI feedback unavailable', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }
}
