import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { AuthenticatedGuard } from '../../auth/authenticated.guard'
import type { AuthedRequest } from '../../auth/owner'
import { PrismaService } from '../../prisma/prisma.service'
import { LtiError } from '../lti-spec'
import { LTI_STORE, type LtiStore } from '../lti-store'
import type { Scenario } from '@id/types'
import { withholdAnswerKey } from '../../simulator/scenarios/answer-key'
import { LtiPlayService, type PlaySession } from './lti-play.service'

/** A standalone play is kept a day: long enough to finish a case in one sitting, or after a break. */
const PLAY_TTL_S = 24 * 60 * 60
const STARTS_PER_MINUTE = 30
const MAX_ID = 200

interface StoredPlay {
  userId: string
  scenarioId: string
  exp: number
}

type Body = Record<string, unknown>
const bodyOf = (b: unknown): Body =>
  typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Body) : {}

/**
 * A text simulation played by a signed-in learner in standalone Interview Differently. It is the same play a
 * course launches (LtiPlayService): the browser never holds the answer key and never sends a score; the server
 * grades each answer, remembers the play and stores the result. Each play belongs to the learner who started it.
 */
@Controller('me/plays')
@UseGuards(AuthenticatedGuard)
export class StandalonePlayController {
  constructor(
    private readonly play: LtiPlayService,
    private readonly prisma: PrismaService,
    @Inject(LTI_STORE) private readonly store: LtiStore
  ) {}

  /** Starts a play of a published scenario the learner may see (public, or their institution's). */
  @Post()
  @HttpCode(201)
  async start(@Req() req: AuthedRequest, @Body() b: unknown) {
    const scenarioId = bodyOf(b).scenarioId
    if (typeof scenarioId !== 'string' || !scenarioId || scenarioId.length > MAX_ID)
      throw new BadRequestException('scenarioId is required')
    if ((await this.store.count('rl:me-play-start', req.userId, 60)) > STARTS_PER_MINUTE)
      throw new HttpException('Too many requests. Wait a minute and try again.', 429)
    const visible = await this.prisma.scenario.findFirst({
      where: {
        scenarioId,
        status: 'published',
        OR: [
          { institutionId: null },
          { institution: { memberships: { some: { userId: req.userId } } } },
        ],
      },
      select: { scenarioId: true },
    })
    if (!visible) throw new NotFoundException(`Scenario ${scenarioId} not found`)
    const playId = randomUUID()
    const stored: StoredPlay = {
      userId: req.userId,
      scenarioId,
      exp: Math.floor(Date.now() / 1000) + PLAY_TTL_S,
    }
    await this.store.put('me-play', playId, stored, PLAY_TTL_S)
    const view = await this.asHttp(() => this.play.view(this.session(playId, stored)))
    return { playId, view }
  }

  @Get(':playId')
  async view(@Req() req: AuthedRequest, @Param('playId') playId: string) {
    const s = await this.mine(req, playId)
    return this.asHttp(() => this.play.view(s))
  }

  @Post(':playId/choice')
  async choice(@Req() req: AuthedRequest, @Param('playId') playId: string, @Body() b: unknown) {
    const s = await this.mine(req, playId)
    const p = bodyOf(b)
    return this.asHttp(() => this.play.choose(s, p.nodeId, p.choiceId))
  }

  @Post(':playId/quant')
  async quant(@Req() req: AuthedRequest, @Param('playId') playId: string, @Body() b: unknown) {
    const s = await this.mine(req, playId)
    const p = bodyOf(b)
    return this.asHttp(() => this.play.grantQuant(s, p.nodeId, p.answer))
  }

  @Post(':playId/sql')
  async sql(@Req() req: AuthedRequest, @Param('playId') playId: string, @Body() b: unknown) {
    const s = await this.mine(req, playId)
    const p = bodyOf(b)
    return this.asHttp(() => this.play.gradeSql(s, p.nodeId, p.sql))
  }

  @Post(':playId/hint')
  async hint(@Req() req: AuthedRequest, @Param('playId') playId: string, @Body() b: unknown) {
    const s = await this.mine(req, playId)
    return this.asHttp(() => this.play.hint(s, bodyOf(b).nodeId))
  }

  /** Scores the finished play on the server and stores the result; a repeat returns the same result. */
  @Post(':playId/complete')
  async complete(@Req() req: AuthedRequest, @Param('playId') playId: string) {
    const s = await this.mine(req, playId)
    const resultId = await this.asHttp(() => this.play.record(s))
    const result = await this.prisma.simulationResult.findUnique({
      where: { id: resultId },
      include: { dimensionScores: true },
    })
    if (!result) throw new NotFoundException('Result not found')
    return result
  }

  /**
   * For the review page, once this learner's play is finished: the case, with the answer key kept only for the
   * nodes the learner answered, and the play's answers as the server graded them.
   */
  @Get(':playId/scenario')
  async review(@Req() req: AuthedRequest, @Param('playId') playId: string) {
    const s = await this.mine(req, playId)
    const run = await this.asHttp(() => this.play.finishedRun(s))
    if (!run) throw new ForbiddenException('Finish the simulation to see its review')
    const row = await this.prisma.scenario.findUnique({ where: { scenarioId: s.ref } })
    if (!row) throw new NotFoundException('Scenario not found')
    const scenario = { ...(row.data as object), scenarioId: row.scenarioId } as unknown as Scenario
    const answered = new Set([
      ...Object.keys(run.choices),
      ...Object.keys(run.quant),
      ...Object.keys(run.sql),
    ])
    const withheld = withholdAnswerKey(scenario)
    return {
      scenario: {
        ...scenario,
        nodes: scenario.nodes.map((n, i) => (answered.has(n.nodeId) ? n : withheld.nodes[i])),
      },
      run,
    }
  }

  /** The play, if it is the caller's; otherwise as if it did not exist. */
  private async mine(req: AuthedRequest, playId: string): Promise<PlaySession> {
    if (typeof playId !== 'string' || playId.length > MAX_ID)
      throw new NotFoundException('Play not found')
    const stored = await this.store.peek<StoredPlay>('me-play', playId)
    if (!stored || stored.userId !== req.userId) throw new NotFoundException('Play not found')
    return this.session(playId, stored)
  }

  private session(playId: string, stored: StoredPlay): PlaySession {
    return { sub: stored.userId, ref: stored.scenarioId, jti: `me:${playId}`, exp: stored.exp }
  }

  private async asHttp<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof LtiError) throw new HttpException(err.message, err.status)
      throw err
    }
  }
}
