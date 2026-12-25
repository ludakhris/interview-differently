import {
  BadRequestException,
  Controller,
  Post,
  Get,
  Body,
  Param,
  HttpCode,
  HttpException,
  HttpStatus,
  ForbiddenException,
  Inject,
  Logger,
  NotFoundException,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ImmersiveSessionsService } from './immersive-sessions.service'
import { TranscriptionService } from '../../transcription/transcription.service'
import { ClerkService } from '../../auth/clerk.service'
import { DAY_S, LTI_STORE, enforceLimit, type LtiStore } from '../../lti/lti-store'
import { AuthenticatedOrLtiGuard, type LtiRequest } from '../../lti/tool/lti-session.guard'
import { assertOwnerOrAdmin, type AuthedRequest } from '../../auth/owner'

type Req = AuthedRequest & Pick<LtiRequest, 'lti'>

const WRITES_PER_MINUTE = 20
/** Interviews a learner may start in a day: each ends in an AI summary. */
const SESSIONS_PER_DAY = 50
/** Recorded answers a learner may send in a day: each is transcribed and given AI feedback. */
const ANSWERS_PER_DAY = 200

/**
 * Stored when transcription ran but heard nothing, so the answer counts as given (and scores low)
 * and the player is not left waiting for a transcript that will never come.
 */
export const NO_SPEECH_TRANSCRIPT = '[No speech was detected in this answer.]'

/**
 * Stored when the transcription service failed outright, so the player can ask for the answer
 * again at once instead of waiting for a transcript that will never come.
 */
export const TRANSCRIPTION_FAILED = '[This answer could not be transcribed.]'

/** Whisper turns silence and room noise into stray words ("Bye."), so a few words is not an answer. */
const MIN_ANSWER_WORDS = 3

/** The transcript to store: what was heard, or the no-speech marker when it is not an answer. */
export function transcriptOrNoSpeech(heard: string): string {
  return heard.trim().split(/\s+/).filter(Boolean).length >= MIN_ANSWER_WORDS
    ? heard.trim()
    : NO_SPEECH_TRANSCRIPT
}

const MAX_ID = 200
const MAX_QUESTION = 20_000
const MAX_DURATION_SECONDS = 24 * 60 * 60

/** A text field of a request body, `min` to `max` characters, or a 400. */
function text(v: unknown, field: string, max: number, min = 1): string {
  if (typeof v !== 'string' || v.length < min || v.length > max)
    throw new BadRequestException(`${field} must be text of at most ${max} characters`)
  return v
}

/** The recorded answer's length: a form field (text) or JSON number of whole seconds, or null. */
function durationOf(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null
  const n = typeof v === 'string' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_DURATION_SECONDS)
    throw new BadRequestException('durationSeconds must be a whole number of seconds')
  return n
}

interface CreateSessionDto {
  scenarioId: string
}

/**
 * Immersive (avatar) sessions. Signed-in only; sessions are created for
 * the caller and every read/write on a session is own-or-admin (#27). An LTI session (#63) is
 * limited by the guard to the routes the player needs and, here, to its own sessions of its ref.
 */
@Controller('immersive-sessions')
@UseGuards(AuthenticatedOrLtiGuard)
export class ImmersiveSessionsController {
  private readonly logger = new Logger(ImmersiveSessionsController.name)

  constructor(
    private readonly service: ImmersiveSessionsService,
    private readonly transcription: TranscriptionService,
    private readonly clerk: ClerkService,
    @Inject(LTI_STORE) private readonly store: LtiStore
  ) {}

  /**
   * Every caller (signed in or launched) may write at most 20 a minute per route, and a day's worth of the
   * writes that cost money (transcription and AI feedback); 429 over that.
   */
  private async limit(req: Req, scope: string, perDay: number) {
    await enforceLimit(this.store, scope, req.userId, WRITES_PER_MINUTE, 60)
    await enforceLimit(this.store, `${scope}-day`, req.userId, perDay, DAY_S)
  }

  @Post()
  @HttpCode(201)
  async createSession(@Req() req: Req, @Body() dto: CreateSessionDto) {
    const scenarioId = text(dto?.scenarioId, 'scenarioId', MAX_ID)
    await this.limit(req, 'immersive-create', SESSIONS_PER_DAY)
    return this.service.createSession(scenarioId, req.userId, !!req.lti)
  }

  @Get('user/:userId')
  async getSessionsForUser(@Req() req: AuthedRequest, @Param('userId') userId: string) {
    await assertOwnerOrAdmin(this.clerk, req, userId)
    return this.service.getSessionsForUser(userId)
  }

  @Get(':sessionId')
  async getSession(@Req() req: Req, @Param('sessionId') sessionId: string) {
    await this.assertSession(req, sessionId)
    try {
      return await this.service.getSession(sessionId)
    } catch (err) {
      if (err instanceof NotFoundException) throw err
      throw new HttpException('Failed to fetch session', HttpStatus.INTERNAL_SERVER_ERROR)
    }
  }

  @Post(':sessionId/responses')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  async createResponse(
    @Req() req: Req,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, string>,
    @UploadedFile() file?: Express.Multer.File
  ) {
    await this.assertSession(req, sessionId)
    const nodeId = text(body?.nodeId, 'nodeId', MAX_ID)
    const questionText = text(body?.questionText, 'questionText', MAX_QUESTION, 0)
    const durationSeconds = durationOf(body?.durationSeconds)
    await this.limit(req, 'immersive-response', ANSWERS_PER_DAY)
    try {
      // Save immediately so the frontend can navigate without waiting for Whisper
      const response = await this.service.createResponse(
        sessionId,
        nodeId,
        questionText,
        null,
        null,
        durationSeconds
      )

      // Transcribe AND upload to private storage in parallel — both are
      // best-effort background tasks that never block the HTTP response.
      if (file?.buffer) {
        void this.transcription
          .transcribe(file.buffer, file.originalname)
          .then((transcript) =>
            // null means the transcription itself failed; '' or a few stray words mean no speech.
            transcript === null ? TRANSCRIPTION_FAILED : transcriptOrNoSpeech(transcript)
          )
          .catch(() => TRANSCRIPTION_FAILED)
          .then((stored) => this.saveTranscript(response.id, stored))

        // Preserve the recorder's content-type so playback works for both
        // audio-only and audio+video webm.
        const contentType = file.mimetype || 'audio/webm'
        const ext = contentType.startsWith('video/') ? 'webm' : 'webm'
        void this.service
          .storeResponseMedia(sessionId, response.id, file.buffer, contentType, ext)
          .catch(() => {
            /* best effort */
          })
      }

      return response
    } catch (err) {
      if (err instanceof NotFoundException) throw err
      throw new HttpException('Failed to save response', HttpStatus.INTERNAL_SERVER_ERROR)
    }
  }

  /**
   * Writes the transcript, retrying the write once and then falling back to the failure marker, so
   * a response is never left without a transcript for the player to wait on. Never throws.
   */
  private async saveTranscript(responseId: string, transcript: string) {
    const tries = [transcript, transcript]
    if (transcript !== TRANSCRIPTION_FAILED) tries.push(TRANSCRIPTION_FAILED)
    for (const value of tries) {
      try {
        await this.service.updateTranscript(responseId, value)
        return
      } catch (err) {
        this.logger.error(`Saving transcript for response ${responseId} failed`, err)
      }
    }
  }

  /** Time-limited signed URL for playing back a candidate's recorded response. */
  @Get(':sessionId/responses/:responseId/media-url')
  async getResponseMediaUrl(
    @Req() req: Req,
    @Param('sessionId') sessionId: string,
    @Param('responseId') responseId: string
  ) {
    await this.assertSession(req, sessionId)
    try {
      return await this.service.getResponseSignedUrl(sessionId, responseId)
    } catch (err) {
      if (err instanceof NotFoundException) throw err
      throw new HttpException('Failed to generate signed URL', HttpStatus.INTERNAL_SERVER_ERROR)
    }
  }

  @Get(':sessionId/responses/:responseId')
  async getResponse(
    @Req() req: Req,
    @Param('sessionId') sessionId: string,
    @Param('responseId') responseId: string
  ) {
    await this.assertSession(req, sessionId)
    try {
      return await this.service.getResponse(sessionId, responseId)
    } catch (err) {
      if (err instanceof NotFoundException) throw err
      throw new HttpException('AI feedback unavailable', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  @Get(':sessionId/summary')
  async getSessionSummary(@Req() req: Req, @Param('sessionId') sessionId: string) {
    await this.assertSession(req, sessionId)
    try {
      return await this.service.getSessionSummary(sessionId)
    } catch (err) {
      if (err instanceof NotFoundException) throw err
      throw new HttpException('Summary generation failed', HttpStatus.SERVICE_UNAVAILABLE)
    }
  }

  /**
   * 404 for unknown sessions, 403 unless the caller owns it or is a full admin. An LTI session
   * has no admin override: it must own the session and the session must be for its ref.
   */
  private async assertSession(req: Req, sessionId: string): Promise<void> {
    if (req.lti) {
      const found = await this.service.getSessionRef(sessionId)
      if (!found) throw new NotFoundException(`Session ${sessionId} not found`)
      if (found.userId !== req.userId || found.scenarioId !== req.lti.ref)
        throw new ForbiddenException('Not authorised to access this record')
      return
    }
    const ownerUserId = await this.service.getSessionOwner(sessionId)
    if (!ownerUserId) throw new NotFoundException(`Session ${sessionId} not found`)
    await assertOwnerOrAdmin(this.clerk, req, ownerUserId)
  }
}
