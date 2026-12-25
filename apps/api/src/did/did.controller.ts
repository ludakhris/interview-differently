import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Req,
  UseGuards,
} from '@nestjs/common'
import { DidService } from './did.service'
import { AuthenticatedGuard } from '../auth/authenticated.guard'
import type { AuthedRequest } from '../auth/owner'
import { DAY_S, LTI_STORE, enforceLimit, type LtiStore } from '../lti/lti-store'

interface CreateStreamDto {
  sourceUrl: string
}

interface SendAnswerDto {
  answer: RTCSessionDescriptionInit
  sessionId: string
}

interface SendIceDto {
  candidate: string
  sdpMid: string
  sdpMLineIndex: number
  sessionId: string
}

interface SendTalkDto {
  text: string
  voiceId: string
  sessionId: string
}

interface CloseStreamDto {
  sessionId: string
}

const MAX_ID = 2000
const MAX_TALK = 20_000
const MAX_SDP = 100_000
// The stream id goes into D-ID's URL path: refuse anything that could reach another path ("/", "..", "?", "%").
const STREAM_ID = /^(?!\.{1,2}$)[^/\\?#%\s]{1,200}$/
/** A stream belongs to the learner who opened it for this long (longer than any interview). */
const STREAM_TTL_S = 4 * 60 * 60
const STREAMS_PER_MINUTE = 5
const STREAMS_PER_DAY = 30
const TALKS_PER_MINUTE = 30
const TALKS_PER_DAY = 300

/** A text field of a request body: a string of `min` to `max` characters, or a 400. */
function text(v: unknown, field: string, max: number, min = 1): string {
  if (typeof v !== 'string' || v.length < min || v.length > max)
    throw new BadRequestException(`${field} must be text of at most ${max} characters`)
  return v
}

function streamIdOf(v: string): string {
  if (!STREAM_ID.test(v)) throw new BadRequestException('streamId is not valid')
  return v
}

function answerOf(v: unknown): RTCSessionDescriptionInit {
  const a = v as { type?: unknown; sdp?: unknown } | null
  if (typeof a !== 'object' || a === null || Array.isArray(a))
    throw new BadRequestException('answer must be an object')
  text(a.type, 'answer.type', 20)
  text(a.sdp, 'answer.sdp', MAX_SDP)
  return a as RTCSessionDescriptionInit
}

/**
 * Signed-in only — every stream costs D-ID credits (#27). Each learner may open a few streams a minute and a
 * day's worth, and only the learner who opened a stream may use or close it.
 */
@Controller('did')
@UseGuards(AuthenticatedGuard)
export class DidController {
  constructor(
    private readonly service: DidService,
    @Inject(LTI_STORE) private readonly store: LtiStore
  ) {}

  /** The stream id, if the caller opened that stream; otherwise as if it did not exist. */
  private async ownStream(req: AuthedRequest, streamId: string): Promise<string> {
    const id = streamIdOf(streamId)
    if ((await this.store.peek<string>('did-stream', id)) !== req.userId)
      throw new NotFoundException('Stream not found')
    return id
  }

  @Get('presenters')
  async getPresenters() {
    try {
      return await this.service.getPresenters()
    } catch {
      throw new HttpException('Failed to fetch presenters', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Post('streams')
  @HttpCode(201)
  async createStream(@Req() req: AuthedRequest, @Body() dto: CreateStreamDto) {
    const sourceUrl = text(dto?.sourceUrl, 'sourceUrl', MAX_ID)
    if (!sourceUrl.startsWith('https://')) throw new BadRequestException('sourceUrl must be https')
    await enforceLimit(this.store, 'did-stream', req.userId, STREAMS_PER_MINUTE, 60)
    await enforceLimit(this.store, 'did-stream-day', req.userId, STREAMS_PER_DAY, DAY_S)
    try {
      const stream = await this.service.createStream(sourceUrl)
      if (typeof stream?.id === 'string' && STREAM_ID.test(stream.id))
        await this.store.put('did-stream', stream.id, req.userId, STREAM_TTL_S)
      return stream
    } catch (err) {
      const raw = err instanceof Error ? err.message : ''
      const msg = raw.includes('Max user sessions reached')
        ? 'Avatar is temporarily busy — please wait a few seconds and try again'
        : raw || 'Failed to create D-ID stream'
      throw new HttpException(msg, HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Post('streams/:streamId/sdp')
  @HttpCode(200)
  async sendAnswer(
    @Req() req: AuthedRequest,
    @Param('streamId') streamId: string,
    @Body() dto: SendAnswerDto
  ) {
    const id = await this.ownStream(req, streamId)
    const answer = answerOf(dto?.answer)
    const sessionId = text(dto?.sessionId, 'sessionId', MAX_ID)
    try {
      return await this.service.sendAnswer(id, answer, sessionId)
    } catch {
      throw new HttpException('Failed to send SDP answer', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Post('streams/:streamId/ice')
  @HttpCode(200)
  async sendIce(
    @Req() req: AuthedRequest,
    @Param('streamId') streamId: string,
    @Body() dto: SendIceDto
  ) {
    const id = await this.ownStream(req, streamId)
    // An end-of-candidates signal has an empty candidate.
    const candidate = text(dto?.candidate, 'candidate', MAX_ID, 0)
    const sdpMid = text(dto?.sdpMid, 'sdpMid', 100, 0)
    const sdpMLineIndex = dto?.sdpMLineIndex
    if (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 1000)
      throw new BadRequestException('sdpMLineIndex must be a whole number')
    const sessionId = text(dto?.sessionId, 'sessionId', MAX_ID)
    try {
      return await this.service.sendIceCandidate(id, candidate, sdpMid, sdpMLineIndex, sessionId)
    } catch {
      throw new HttpException('Failed to send ICE candidate', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Post('streams/:streamId/talk')
  @HttpCode(200)
  async sendTalk(
    @Req() req: AuthedRequest,
    @Param('streamId') streamId: string,
    @Body() dto: SendTalkDto
  ) {
    const id = await this.ownStream(req, streamId)
    const talk = text(dto?.text, 'text', MAX_TALK)
    const voiceId = text(dto?.voiceId, 'voiceId', 100)
    const sessionId = text(dto?.sessionId, 'sessionId', MAX_ID)
    await enforceLimit(this.store, 'did-talk', req.userId, TALKS_PER_MINUTE, 60)
    await enforceLimit(this.store, 'did-talk-day', req.userId, TALKS_PER_DAY, DAY_S)
    try {
      return await this.service.sendTalk(id, talk, voiceId, sessionId)
    } catch {
      throw new HttpException('Failed to send talk request', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Delete('streams/:streamId')
  @HttpCode(200)
  async closeStream(
    @Req() req: AuthedRequest,
    @Param('streamId') streamId: string,
    @Body() dto: CloseStreamDto
  ) {
    const id = await this.ownStream(req, streamId)
    const sessionId = text(dto?.sessionId, 'sessionId', MAX_ID)
    try {
      return await this.service.closeStream(id, sessionId)
    } catch {
      throw new HttpException('Failed to close stream', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }
}
