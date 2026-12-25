import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@clerk/react'
import { Nav } from '@/components/Nav'
import { LtiNav } from '@/components/LtiNav'
import { useLtiBrand } from '@/components/LtiBrandProvider'
import { ltiAccent } from '@/lib/brand'
import { ChoiceCard } from '@/components/ChoiceCard'
import { ContextPanel } from '@/components/ContextPanel'
import { MetricChart } from '@/components/MetricChart'
import { ScenarioSidebar } from '@/components/ScenarioSidebar'
import { PreviewGate } from '@/components/PreviewGate'
import { PhaseStepper } from '@/components/PhaseStepper'
import { InlineExhibits } from '@/components/InlineExhibits'
import { KeyDataPanel, isKeyDataLayout } from '@/components/keydata/KeyDataPanel'
import { QuantNode } from '@/components/quant/QuantNode'
import { SqlNode } from '@/components/sql/SqlNode'
import { recordSimulationAttempt } from '@/services/resultsService'
import { completeLtiPlay } from '@/services/ltiService'
import { ltiPlayGrader, type PlayView } from '@/services/ltiPlayService'
import {
  completeStandalonePlay,
  fetchReview,
  fetchStandalonePlay,
  standaloneGrader,
  startPlay,
  type StandalonePlay,
} from '@/services/standalonePlayService'
import { PlayGraderProvider } from '@/components/PlayGraderContext'
import { LtiScoreSent } from '@/components/LtiScoreSent'
import { useSimulation, type RemotePlay } from '@/hooks/useSimulation'
import { useRole } from '@/hooks/useRole'
import { useScenario, useScenarios } from '@/hooks/useScenarios'
import { buildPhaseViews, getPhaseForNode } from '@/lib/phases'
import type { Scenario } from '@id/types'
import type { TrackMeta } from '@/hooks/useScenarios'

/**
 * `ltiMode` (set by /lti/play/:scenarioId): the learner has no Clerk session. The play runs through
 * the API, which grades each answer and decides the score (`playInit` is where it stands, for a
 * reload); the page asks it to hand the score back to LearnDifferently on completion and never
 * links to other pages.
 */
export function SimulationPage({
  ltiMode = false,
  playInit,
}: { ltiMode?: boolean; playInit?: PlayView } = {}) {
  const { scenarioId } = useParams<{ scenarioId: string }>()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const isPreview = searchParams.get('builderPreview') === 'true'

  const { isLoaded, isSignedIn, userId } = useAuth()
  const { isAnyAdmin } = useRole()
  const { scenario: liveScenario, isLoading } = useScenario(scenarioId)
  const { trackMeta } = useScenarios()

  // In preview mode, load the scenario from sessionStorage (saved by the builder)
  const previewScenario = useMemo<Scenario | null>(() => {
    if (!isPreview || !scenarioId) return null
    try {
      const stored = sessionStorage.getItem(`builder-preview-${scenarioId}`)
      return stored ? (JSON.parse(stored) as Scenario) : null
    } catch {
      return null
    }
  }, [isPreview, scenarioId])

  const scenario = isPreview ? previewScenario : liveScenario

  // A signed-in learner's own play is graded on the server, like a launched one: start it (or pick up the one
  // this tab began) once the case has loaded. The builder's preview grades in the browser, as before, and so
  // does an author playing a case the server will not start for a learner (a draft, another institution's).
  const wantsPlay = !ltiMode && !isPreview && isLoaded && !!isSignedIn && !!userId
  const playKey = wantsPlay && scenarioId ? `${userId}:${scenarioId}` : null
  const [play, setPlay] = useState<{ key: string; play: StandalonePlay } | null>(null)
  const [playError, setPlayError] = useState<{ key: string; message: string } | null>(null)
  const hasCase = !!liveScenario
  useEffect(() => {
    if (!playKey || !hasCase) return
    let cancelled = false
    openPlay(playKey)
      .then((p) => {
        if (!cancelled) setPlay({ key: playKey, play: p })
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setPlayError({
            key: playKey,
            message: err instanceof Error ? err.message : 'We could not start this simulation.',
          })
      })
    return () => {
      cancelled = true
    }
  }, [playKey, hasCase])
  const currentPlay = play && play.key === playKey ? play.play : null
  const currentError = playError && playError.key === playKey ? playError.message : null
  // an author whose play the server will not start plays it here, graded in the browser and saved nowhere
  const authorLocal = !!currentError && isAnyAdmin
  const standalone = !!playKey && !authorLocal

  // Hard gate at the wrapper level — unsigned visitors never instantiate
  // SimulationContent and never call useSimulation, so the absence of
  // `scenario.nodes` (the summary form returned by the API for guests)
  // can't crash the hook. The summary still gives us scenario.track so
  // the Nav shows the right track label.
  const isGated = !ltiMode && isLoaded && !isSignedIn && !isPreview

  useEffect(() => {
    if (!isLoading && !scenario && !isGated && !ltiMode) {
      navigate('/dashboard')
    }
  }, [isLoading, scenario, navigate, isGated, ltiMode])

  if (ltiMode && !isLoading && !scenario) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center px-6">
        <p className="text-fg text-[15px] text-center max-w-md">
          We could not load this scenario. Go back to your course and start again.
        </p>
      </div>
    )
  }

  if (standalone && currentError) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center px-6">
        <p className="text-fg text-[15px] text-center max-w-md">{currentError}</p>
      </div>
    )
  }

  if ((isLoading && !isPreview) || !scenario || (standalone && !currentPlay)) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <p className="text-slate-mid text-[14px]">Loading simulation...</p>
      </div>
    )
  }

  if (isGated) {
    const meta = trackMeta[scenario.track]
    return (
      <div className="min-h-screen bg-surface flex flex-col">
        <Nav trackLabel={meta?.label} />
        <div className="relative flex-1 flex items-center justify-center">
          <PreviewGate scenarioId={scenarioId!} />
        </div>
      </div>
    )
  }

  const content = (
    <SimulationContent
      scenario={scenario}
      scenarioId={scenarioId!}
      trackMeta={trackMeta}
      isPreview={isPreview}
      ltiMode={ltiMode}
      playInit={playInit}
      key={currentPlay?.playId ?? 'local'}
      play={standalone ? currentPlay : null}
    />
  )
  if (ltiMode) return <PlayGraderProvider value={ltiPlayGrader}>{content}</PlayGraderProvider>
  if (standalone && currentPlay)
    return (
      <PlayGraderProvider value={standaloneGrader(currentPlay.playId)}>
        {content}
      </PlayGraderProvider>
    )
  return content
}

/**
 * The play for `<userId>:<scenarioId>`: the one this tab began, if it is still open, else a new one. A request
 * already on its way is shared, so a re-run effect (React's development double run) does not start two.
 * A kept play that is finished but not yet scored is kept too: the page scores it.
 */
const opening = new Map<string, Promise<StandalonePlay>>()
function openPlay(key: string): Promise<StandalonePlay> {
  const pending = opening.get(key)
  if (pending) return pending
  const scenarioId = key.slice(key.indexOf(':') + 1)
  const storeKey = `play-${key}`
  const fresh = () =>
    startPlay(scenarioId).then((p) => {
      sessionStorage.setItem(storeKey, p.playId)
      return p
    })
  const kept = sessionStorage.getItem(storeKey)
  const p = (
    kept
      ? fetchStandalonePlay(kept).then(
          (view) => ({ playId: kept, view }),
          () => fresh()
        )
      : fresh()
  ).finally(() => opening.delete(key))
  opening.set(key, p)
  return p
}

const contextSectionLabel: Record<string, string> = {
  monitor: 'Live Metrics',
  table: 'Key Data',
  finding: 'Security Finding',
  'tile-grid': 'Key Data',
  'hero-list': 'Key Data',
  'context-cards': 'Key Data',
  'briefing-sections': 'Briefing',
}

function SimulationContent({
  scenario,
  scenarioId,
  trackMeta,
  isPreview = false,
  ltiMode = false,
  playInit,
  play = null,
}: {
  scenario: Scenario
  scenarioId: string
  trackMeta: Record<string, TrackMeta>
  isPreview?: boolean
  ltiMode?: boolean
  playInit?: PlayView
  /** A signed-in learner's server-graded play (null in the builder's preview). */
  play?: StandalonePlay | null
}) {
  const navigate = useNavigate()
  const builderPath = `/builder/${scenarioId}`
  const meta = trackMeta[scenario.track]
  // the tenant's accent in a launch; the brand blue standalone
  const accent = ltiAccent(useLtiBrand(), meta?.color)

  const auth = useAuth()
  // LTI learners have no Clerk session; the API stamps the real user id from
  // the LTI token, so the placeholder id here is ignored.
  const isLoaded = ltiMode || auth.isLoaded
  const isSignedIn = ltiMode || auth.isSignedIn
  const userId = ltiMode ? 'lti' : auth.userId

  // Record one attempt per page mount, regardless of how many times React
  // re-runs the effect (StrictMode double-mount in dev would otherwise
  // create two attempts and skew completion rate).
  const attemptRecorded = useRef(false)
  useEffect(() => {
    if (isPreview) return
    if (!isLoaded || !isSignedIn || !userId || !scenarioId) return
    if (attemptRecorded.current) return
    attemptRecorded.current = true
    void recordSimulationAttempt({ userId, scenarioId, track: scenario.track })
  }, [isLoaded, isSignedIn, userId, scenarioId, scenario.track, isPreview])

  // the server could not score a finished standalone play; the learner can ask again
  const [finishFailed, setFinishFailed] = useState(false)
  const [finishTry, setFinishTry] = useState(0)
  const finishing = useRef(false)
  const remote = useMemo<RemotePlay | undefined>(() => {
    if (ltiMode && playInit) return { grader: ltiPlayGrader, initial: playInit }
    if (play)
      return {
        grader: standaloneGrader(play.playId),
        initial: play.view,
        refresh: () => fetchStandalonePlay(play.playId),
      }
    return undefined
  }, [ltiMode, playInit, play])

  const {
    currentNode,
    selectedChoice,
    setSelectedChoice,
    submitChoice,
    playError,
    isTransitioning,
    advanceTransition,
    isComplete,
    stepNumber,
    totalDecisionNodes,
    computeResult,
    choicesMade,
    submitQuant,
    advanceQuant,
    buildCarryForward,
    markHintUsed,
    quantAnswers,
    submitSql,
    advanceSql,
    sqlAnswers,
  } = useSimulation(scenario, remote)

  // Gate the entire simulation for unauthenticated visitors — case content
  // (data tables, exhibits, decisions, quant prompts) is the product, and
  // the briefing page already gives marketing visitors a no-spoiler preview.
  // Builder preview mode + signed-in users see the simulation as normal.
  const isGated = isLoaded && !isSignedIn && !isPreview

  useEffect(() => {
    if (!isComplete) return
    // Gate covers the page — don't auto-navigate to /feedback for guests; the
    // sign-up overlay should prompt them first, then re-render the simulation
    // once authenticated. Preview mode + signed-in users continue as before.
    if (isGated || ltiMode) return
    if (isPreview) {
      // Preview mode: skip writing results; return to builder canvas
      setTimeout(() => navigate(`/builder/${scenarioId}`), 600)
    } else if (play) {
      // The server scores the play and stores the result. The review is built from the case and the answers as
      // the server graded them, which it hands over now that the play is over.
      if (finishing.current) return
      finishing.current = true
      let cancelled = false
      Promise.all([completeStandalonePlay(play.playId), fetchReview(play.playId)])
        .then(([stored, review]) => {
          if (cancelled) return
          const breakdown = computeResult(review.scenario, review.run)
          const result = {
            ...breakdown,
            id: stored.id,
            overallScore: stored.overallScore,
            dimensionScores: breakdown.dimensionScores.map((d) => {
              const s = stored.dimensionScores.find((x) => x.dimension === d.dimension)
              return s ? { ...d, score: s.score, quality: s.quality, feedback: s.feedback } : d
            }),
          }
          sessionStorage.removeItem(`play-${userId}:${scenarioId}`)
          sessionStorage.setItem(`result-${scenarioId}`, JSON.stringify(result))
          navigate(`/scenario/${scenarioId}/feedback`)
        })
        .catch(() => {
          finishing.current = false
          if (!cancelled) setFinishFailed(true)
        })
      return () => {
        cancelled = true
        finishing.current = false
      }
    } else {
      // an author's own run of a case the server would not start: shown for review, saved nowhere
      const result = computeResult()
      sessionStorage.setItem(`result-${scenarioId}`, JSON.stringify(result))
      setTimeout(() => navigate(`/scenario/${scenarioId}/feedback`), 600)
    }
  }, [
    isComplete,
    isGated,
    isPreview,
    scenarioId,
    navigate,
    computeResult,
    ltiMode,
    play,
    finishTry,
    userId,
  ])

  // LTI hand-back: ask the API to score the play it recorded and report it to LearnDifferently,
  // then return the learner there. Retry asks again; the API reuses the stored result.
  const [ltiStatus, setLtiStatus] = useState<'idle' | 'sending' | 'error' | 'sent'>('idle')
  const [ltiCourseUrl, setLtiCourseUrl] = useState<string | null>(null)
  const sendLtiScore = useCallback(async () => {
    setLtiStatus('sending')
    try {
      const done = await completeLtiPlay()
      if (!done.ok) {
        setLtiStatus('error')
      } else if (done.navigateTo) {
        window.location.assign(done.navigateTo)
      } else {
        setLtiCourseUrl(done.courseUrl)
        setLtiStatus('sent')
      }
    } catch (err) {
      console.warn('LTI score hand-back failed:', err)
      setLtiStatus('error')
    }
  }, [])
  const ltiStarted = useRef(false)
  useEffect(() => {
    if (!ltiMode || !isComplete || ltiStarted.current) return
    ltiStarted.current = true
    void sendLtiScore()
  }, [ltiMode, isComplete, sendLtiScore])

  // ── Phase + exhibits plumbing ─────────────────────────────────────────────
  // Hooks must run on every render (rules-of-hooks), so they're declared
  // *before* the isComplete early return below — even though the values are
  // only consumed in the main render path.
  // Treat both decision answers and quant submissions as "node answered" so
  // the phase stepper marks them complete consistently.
  const answeredNodeIds = useMemo(
    () =>
      new Set([
        ...Object.keys(choicesMade),
        ...Object.keys(quantAnswers),
        ...Object.keys(sqlAnswers),
      ]),
    [choicesMade, quantAnswers, sqlAnswers]
  )
  const phaseViews = useMemo(
    () => buildPhaseViews(scenario, currentNode.nodeId, answeredNodeIds),
    [scenario, currentNode.nodeId, answeredNodeIds]
  )
  const currentPhase = useMemo(
    () => getPhaseForNode(scenario, currentNode.nodeId),
    [scenario, currentNode.nodeId]
  )

  // Hard gate — when an unauthenticated visitor lands on /play we render only
  // the nav and the sign-up overlay. The simulation content (narrative,
  // panels, exhibits, choices, quant prompts) never enters the DOM, so the
  // case body can't be scraped by viewing source. The marketing/briefing
  // page upstream gives a no-spoiler preview for prospects.
  //
  // NOTE: the GET /api/scenarios endpoint is still public, so a determined
  // visitor can fetch the JSON directly. Closing that hole means requiring
  // auth on the API layer, which is tracked separately.
  if (isGated) {
    return (
      <div className="min-h-screen bg-surface flex flex-col">
        <Nav trackLabel={meta?.label} />
        <div className="relative flex-1 flex items-center justify-center">
          <PreviewGate scenarioId={scenarioId} />
        </div>
      </div>
    )
  }

  if (isComplete && ltiMode) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center px-6">
        <div className="text-center animate-fade-in max-w-md">
          {ltiStatus === 'error' ? (
            <>
              <p className="font-display font-bold text-[18px] text-fg mb-2">
                We could not send your score
              </p>
              <p className="text-[14px] text-slate-mid mb-6">
                Your answers are finished, but your score has not reached your course yet. Check
                your connection and try again.
              </p>
              <button
                onClick={() => void sendLtiScore()}
                className="bg-primary hover:bg-accent text-on-primary font-display font-semibold text-[14px] px-8 py-3 rounded-lg transition-colors"
              >
                Retry
              </button>
            </>
          ) : ltiStatus === 'sent' ? (
            <LtiScoreSent courseUrl={ltiCourseUrl} />
          ) : (
            <p className="font-display font-bold text-[18px] text-fg">Sending your score...</p>
          )}
        </div>
      </div>
    )
  }

  if (isComplete) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <div className="text-center animate-fade-in">
          <div className="text-4xl mb-4">✓</div>
          <p className="font-display font-bold text-[18px] text-fg">
            {isPreview
              ? 'Preview complete — returning to builder...'
              : finishFailed
                ? 'We could not score your responses.'
                : 'Evaluating your responses...'}
          </p>
          {finishFailed && (
            <button
              onClick={() => {
                setFinishFailed(false)
                setFinishTry((n) => n + 1)
              }}
              className="mt-6 bg-primary hover:bg-accent text-on-primary font-display font-semibold text-[14px] px-8 py-3 rounded-lg transition-colors"
            >
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }

  const stepLabel =
    currentNode.type === 'decision' || currentNode.type === 'quant' || currentNode.type === 'sql'
      ? `Step ${stepNumber} of ${totalDecisionNodes}`
      : 'Outcome'

  const display = scenario.display
  const ctxStyle = display?.contextStyle ?? 'monitor'
  const ctxLabel = contextSectionLabel[ctxStyle] ?? 'Live Metrics'

  // Exhibits render inline (above KeyData on the first phase, after KeyData
  // on subsequent phases) rather than in a right-rail. The first-phase
  // exhibits read as scenario intro; later-phase exhibits read as new
  // evidence introduced for that stage.
  const hasPhases = Boolean(scenario.phases?.length)
  const exhibitCatalog = scenario.exhibits ?? []
  const phaseIndex =
    currentPhase && scenario.phases
      ? scenario.phases.findIndex((p) => p.id === currentPhase.id)
      : -1
  const isFirstPhase = phaseIndex === 0
  const exhibitsLabel = isFirstPhase ? 'Brief' : 'Exhibits'

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {isPreview && (
        <div className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-between px-6 py-3 bg-surface-alt border-t border-amber-500/30">
          <div className="flex items-center gap-2.5">
            <span className="text-amber-400 text-[13px]">◈</span>
            <span className="text-[12px] font-semibold text-amber-400 uppercase tracking-widest">
              Preview Mode
            </span>
            <span className="text-[12px] text-slate-mid">— responses are not saved</span>
          </div>
          <button
            onClick={() => navigate(builderPath)}
            className="text-[12px] font-medium text-slate-mid hover:text-slate-light transition-colors"
          >
            ← Back to builder
          </button>
        </div>
      )}
      {ltiMode ? (
        <LtiNav trackLabel={meta?.label} stepLabel={stepLabel} />
      ) : (
        <Nav trackLabel={meta?.label} stepLabel={stepLabel} wide />
      )}

      {hasPhases && <PhaseStepper phases={phaseViews} accentColor={accent} />}

      <div className="flex flex-1">
        {/* Sidebar — only on lg+ screens */}
        {display && (
          <ScenarioSidebar
            sections={display.sidebar}
            contextStyle={ctxStyle}
            accentColor={accent}
          />
        )}

        {/* Main scrollable content */}
        <div className={`relative flex-1 min-w-0 overflow-y-auto ${isPreview ? 'pb-14' : ''}`}>
          {/* Main render — only reached for signed-in / preview-mode visitors;
              gated guests are short-circuited at the top with the sign-up
              overlay so simulation content never enters the DOM here. */}
          <div>
            {/* ── Transition node ── */}
            {currentNode.type === 'transition' && (
              <div className="max-w-2xl mx-auto px-6 py-16 animate-fade-in">
                <div className="bg-surface-alt border border-edge/10 rounded-2xl p-8 mb-8">
                  <div
                    className="text-[11px] font-mono font-medium uppercase tracking-[0.14em] mb-4"
                    style={{ color: accent }}
                  >
                    What happened next
                  </div>
                  <p className="text-[15px] text-fg leading-relaxed font-light">
                    {currentNode.narrative}
                  </p>
                </div>
                <div className="flex justify-end">
                  <button
                    onClick={advanceTransition}
                    className="bg-primary hover:bg-accent text-on-primary font-display font-semibold text-[14px] px-8 py-3 rounded-lg transition-colors"
                  >
                    Continue
                  </button>
                </div>
              </div>
            )}

            {/* ── Quant node ── */}
            {currentNode.type === 'quant' && (
              <div className="max-w-3xl mx-auto px-6 py-8 animate-slide-up">
                {hasPhases && (
                  <div className="mb-6">
                    <InlineExhibits
                      phase={currentPhase}
                      catalog={exhibitCatalog}
                      accentColor={accent}
                      label={exhibitsLabel}
                    />
                  </div>
                )}
                {/* key on nodeId — React would otherwise reuse the same QuantNode
                  instance across consecutive quant nodes (because their position
                  in the render tree is identical), carrying `submitted` and the
                  typed values from the previous node into the new one. */}
                <QuantNode
                  key={currentNode.nodeId}
                  node={currentNode}
                  carryForward={buildCarryForward(currentNode.nodeId)}
                  onSubmit={submitQuant}
                  onHintUsed={markHintUsed}
                />
                {quantAnswers[currentNode.nodeId] && currentNode.nextNodeId && (
                  <div className="mt-6 flex justify-end">
                    <button
                      onClick={advanceQuant}
                      className="bg-primary hover:bg-accent text-on-primary font-display font-semibold text-[14px] px-8 py-3 rounded-lg transition-colors"
                    >
                      Continue
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ── SQL node ── */}
            {currentNode.type === 'sql' && currentNode.sql && (
              <div className="max-w-4xl mx-auto px-6 py-8 animate-slide-up">
                {hasPhases && (
                  <div className="mb-6">
                    <InlineExhibits
                      phase={currentPhase}
                      catalog={exhibitCatalog}
                      accentColor={accent}
                      label={exhibitsLabel}
                    />
                  </div>
                )}
                <SqlNode
                  key={currentNode.nodeId}
                  node={currentNode}
                  onSubmit={submitSql}
                  onHintUsed={markHintUsed}
                />
                {sqlAnswers[currentNode.nodeId] && currentNode.nextNodeId && (
                  <div className="mt-6 flex justify-end">
                    <button
                      onClick={advanceSql}
                      className="bg-primary hover:bg-accent text-on-primary font-display font-semibold text-[14px] px-8 py-3 rounded-lg transition-colors"
                    >
                      Continue
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ── Decision node ── */}
            {currentNode.type === 'decision' && (
              <div className="max-w-4xl mx-auto px-6 py-8 animate-slide-up">
                {/* Phase 1 exhibits read as scenario intro — render above the
                  KeyData block so the candidate frames the case before any
                  numbers. Phase 2+ exhibits render below KeyData. */}
                {hasPhases && isFirstPhase && (
                  <div className="mb-6">
                    <InlineExhibits
                      phase={currentPhase}
                      catalog={exhibitCatalog}
                      accentColor={accent}
                      label={exhibitsLabel}
                    />
                  </div>
                )}

                {/* Alert banner (ops P1 alert, shown on first step) */}
                {display?.alertBanner && stepNumber === 1 && (
                  <div className="flex items-start gap-3 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 mb-5">
                    <span className="text-amber-400 text-[18px] shrink-0 mt-0.5">
                      {display.alertBanner.icon}
                    </span>
                    <div>
                      <p className="text-[10px] font-mono font-medium uppercase tracking-[0.14em] text-amber-400 mb-1">
                        {display.alertBanner.title}
                      </p>
                      <p className="text-[13px] text-fg/80 leading-relaxed">
                        {display.alertBanner.body}
                      </p>
                    </div>
                  </div>
                )}

                {/* Context display — full width above narrative */}
                {currentNode.contextPanels && currentNode.contextPanels.length > 0 && (
                  <div
                    className={
                      ctxStyle === 'monitor'
                        ? 'sim-dark bg-surface rounded-2xl p-4 sm:p-5 mb-6'
                        : 'mb-6'
                    }
                  >
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-slate-mid mb-3">
                      {ctxLabel}
                    </p>
                    {currentNode.chart && <MetricChart config={currentNode.chart} />}
                    {isKeyDataLayout(ctxStyle) ? (
                      <KeyDataPanel
                        layout={ctxStyle}
                        panels={currentNode.contextPanels}
                        accentColor={accent}
                      />
                    ) : (
                      <ContextPanel
                        panels={currentNode.contextPanels}
                        contextStyle={ctxStyle}
                        incidentMeta={display?.incidentMeta}
                      />
                    )}
                  </div>
                )}

                {/* Phase 2+ exhibits render between KeyData and the question —
                  they're new evidence introduced for this stage rather than
                  framing context for the whole case. */}
                {hasPhases && !isFirstPhase && (
                  <div className="mb-6">
                    <InlineExhibits
                      phase={currentPhase}
                      catalog={exhibitCatalog}
                      accentColor={accent}
                      label={exhibitsLabel}
                    />
                  </div>
                )}

                {/* Narrative + choices — stacked. Choices read as the answer
                  to the narrative above, not as a parallel column. */}
                <div className="bg-surface-alt rounded-2xl border border-edge/10 p-6 mb-6">
                  <p className="text-[15px] text-fg leading-[1.7] font-light">
                    {currentNode.narrative}
                  </p>
                </div>

                <div>
                  <p className="text-[12px] font-mono font-medium uppercase tracking-[0.14em] text-slate-mid mb-3">
                    What do you do?
                  </p>
                  <div className="space-y-3">
                    {currentNode.choices?.map((choice) => (
                      <ChoiceCard
                        key={choice.id}
                        id={choice.id}
                        text={choice.text}
                        selected={selectedChoice === choice.id}
                        onSelect={setSelectedChoice}
                      />
                    ))}
                  </div>

                  {playError && (
                    <p role="alert" className="mt-4 text-[13px] text-amber-300">
                      {playError}
                    </p>
                  )}
                  <div className="mt-5 flex items-center justify-between">
                    <span className="text-[13px] text-slate-light">
                      {selectedChoice ? 'Ready to submit' : 'Select an action'}
                    </span>
                    <button
                      onClick={() => selectedChoice && submitChoice(selectedChoice)}
                      disabled={!selectedChoice || isTransitioning}
                      className={`
                      font-display font-semibold text-[14px] px-7 py-3 rounded-lg transition-all
                      ${
                        selectedChoice
                          ? 'bg-primary hover:bg-accent text-on-primary cursor-pointer'
                          : 'bg-ink/10 text-slate-light cursor-not-allowed'
                      }
                    `}
                    >
                      Submit
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          {/* end main render wrapper */}
        </div>
      </div>
    </div>
  )
}
