import type { QuantAnswer, QuantFieldResult, Scenario } from '@id/types'
import { playCall, type PlayGrader, type PlayView } from './ltiPlayService'

/**
 * A text simulation played in standalone Interview Differently. Like a launched play, the API holds the answer
 * key, grades each answer and stores the result; the page sends answers and shows what comes back.
 * (apps/api/src/lti/tool/standalone-play.controller.ts.)
 */

export interface StandalonePlay {
  playId: string
  view: PlayView
}

/** The result the server stored for a finished play. */
export interface PlayResult {
  id: string
  overallScore: number
  dimensionScores: { dimension: string; score: number; quality: string; feedback: string }[]
}

const base = (playId: string) => `/me/plays/${encodeURIComponent(playId)}`

export const startPlay = (scenarioId: string): Promise<StandalonePlay> =>
  playCall('/me/plays', 'POST', '', { scenarioId })

export const fetchStandalonePlay = (playId: string): Promise<PlayView> =>
  playCall(base(playId), 'GET', '')

export const completeStandalonePlay = (playId: string): Promise<PlayResult> =>
  playCall(base(playId), 'POST', '/complete')

/** A finished play's answers, as the server graded them. */
export interface GradedRun {
  choices: Record<string, string>
  quant: Record<string, { answer: QuantAnswer; results: QuantFieldResult[] }>
  sql: Record<string, { sql: string; correct: boolean }>
  hints: string[]
}

/**
 * What the review page is built from, once the play is done: the case (with the answer key for the nodes the
 * learner answered) and the graded answers.
 */
export const fetchReview = (playId: string): Promise<{ scenario: Scenario; run: GradedRun }> =>
  playCall(base(playId), 'GET', '/scenario')

export const standaloneGrader = (playId: string): PlayGrader => ({
  choose: (nodeId, choiceId) => playCall(base(playId), 'POST', '/choice', { nodeId, choiceId }),
  quant: (nodeId, answer) => playCall(base(playId), 'POST', '/quant', { nodeId, answer }),
  sql: (nodeId, sql) => playCall(base(playId), 'POST', '/sql', { nodeId, sql }),
  hint: (nodeId) => playCall(base(playId), 'POST', '/hint', { nodeId }),
})
