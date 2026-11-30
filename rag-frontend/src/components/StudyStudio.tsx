import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  Add,
  ArrowBack,
  ArrowForward,
  AutoAwesome,
  Bolt,
  CancelOutlined,
  CheckCircleOutlined,
  Close,
  EmojiEventsOutlined,
  LightbulbOutlined,
  LocalFireDepartment,
  MilitaryTechOutlined,
  PictureAsPdf,
  QuizOutlined,
  Replay,
  RestartAlt,
  TimerOutlined,
} from "@mui/icons-material";
import { CircularProgress } from "@mui/material";

import "./StudyStudio.css";
import type { RagDocument, StudyQuiz } from "../api";
import { generateStudyQuiz, getApiError } from "../api";
import { formatDurationMs } from "../utils/format";

interface StudyStudioProps {
  documents: RagDocument[];
  selectedIds: string[];
  loadingDocuments: boolean;
  /** Select / deselect a PDF. Enables the remove (and re-add) buttons in setup. */
  onToggleDocument?: (id: string) => void;
}

type Difficulty = "easy" | "medium" | "hard";
type Phase = "setup" | "playing" | "results";
type Rank = "S" | "A" | "B" | "C" | "D";

interface Profile {
  xp: number;
  quizzes: number;
  correct: number;
  answered: number;
  bestStreak: number;
  perfects: number;
  badges: string[];
}

interface Gain {
  xp: number;
  streak: number;
  fast: boolean;
  halved: boolean;
}

interface RunResult {
  correctCount: number;
  accuracy: number;
  xpGained: number;
  perfectBonus: number;
  rank: Rank;
  avgTime: number;
  totalTime: number;
  bestStreak: number;
  newBadges: string[];
  leveledUp: boolean;
  newLevel: number;
  missed: number[];
}

/* ---------- Game config ---------- */

const MAX_DOCS = 10; // matches the backend limit
const PROFILE_KEY = "documind-study-profile";
const FAST_SECONDS = 10;
const QUESTION_COUNTS = [3, 5, 7, 10];

const DIFFICULTY: Record<Difficulty, { label: string; mult: number; desc: string }> = {
  easy: { label: "Easy", mult: 1, desc: "Core facts & definitions" },
  medium: { label: "Medium", mult: 1.5, desc: "Concepts & relationships" },
  hard: { label: "Hard", mult: 2, desc: "Deep understanding" },
};

const GEN_STEPS = [
  "Reading your PDFs",
  "Finding key concepts",
  "Checking topic relevance",
  "Writing your questions",
];

const BADGES: Record<string, { label: string; desc: string }> = {
  first_quiz: { label: "First Steps", desc: "Complete your first quiz" },
  flawless: { label: "Flawless", desc: "Answer every question correctly (3+ questions)" },
  on_fire: { label: "On Fire", desc: "Reach a 3-answer streak" },
  unstoppable: { label: "Unstoppable", desc: "Reach a 5-answer streak" },
  speed_demon: { label: "Speed Demon", desc: "Average under 12 seconds per answer" },
  deep_diver: { label: "Deep Diver", desc: "Score 70%+ on a hard quiz" },
  scholar: { label: "Scholar", desc: "Complete 10 quizzes" },
};

const RANK_TEXT: Record<Rank, string> = {
  S: "Legendary run!",
  A: "Excellent work!",
  B: "Solid performance",
  C: "Getting there",
  D: "Keep practicing",
};

const EMPTY_PROFILE: Profile = {
  xp: 0,
  quizzes: 0,
  correct: 0,
  answered: 0,
  bestStreak: 0,
  perfects: 0,
  badges: [],
};

const CONFETTI_COLORS = ["var(--primary)", "var(--accent)", "var(--violet)", "var(--green)", "var(--amber)"];
const CONFETTI = Array.from({ length: 26 }, (_, i) => ({
  x: ((i * 83) % 460) - 230,
  duration: 1.8 + ((i * 37) % 12) / 10,
  delay: ((i * 13) % 7) / 10,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
}));

/* ---------- Helpers ---------- */

function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return EMPTY_PROFILE;

    const parsed = JSON.parse(raw) as Partial<Profile>;
    return {
      ...EMPTY_PROFILE,
      ...parsed,
      badges: Array.isArray(parsed.badges) ? parsed.badges : [],
    };
  } catch {
    return EMPTY_PROFILE;
  }
}

function saveProfile(profile: Profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Progress simply won't persist if storage is blocked.
  }
}

const levelFor = (xp: number) => Math.floor(Math.sqrt(xp / 50)) + 1;
const levelStart = (level: number) => 50 * (level - 1) ** 2;
const levelEnd = (level: number) => 50 * level ** 2;

function rankFor(accuracy: number): Rank {
  if (accuracy >= 100) return "S";
  if (accuracy >= 85) return "A";
  if (accuracy >= 70) return "B";
  if (accuracy >= 50) return "C";
  return "D";
}

/* ---------- Component ---------- */

export default function StudyStudio({
  documents,
  selectedIds,
  loadingDocuments,
  onToggleDocument,
}: StudyStudioProps) {
  // setup
  const [topic, setTopic] = useState("");
  const [questionCount, setQuestionCount] = useState(5);
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [generating, setGenerating] = useState(false);
  const [genStep, setGenStep] = useState(0);
  const [error, setError] = useState("");

  // quiz + game
  const [quiz, setQuiz] = useState<StudyQuiz | null>(null);
  const [phase, setPhase] = useState<Phase>("setup");
  const [profile, setProfile] = useState<Profile>(loadProfile);

  // current run
  const [order, setOrder] = useState<number[]>([]);
  const [position, setPosition] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [xpByQ, setXpByQ] = useState<Record<number, number>>({});
  const [timeByQ, setTimeByQ] = useState<Record<number, number>>({});
  const [eliminated, setEliminated] = useState<Record<number, number[]>>({});
  const [lifelineAvailable, setLifelineAvailable] = useState(true);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [gain, setGain] = useState<Gain | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<RunResult | null>(null);

  const startRef = useRef(Date.now());
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});

  /* ----- derived ----- */

  const selectedDocuments = documents.filter((doc) => selectedIds.includes(doc.documentId));
  const availableDocuments = documents.filter((doc) => !selectedIds.includes(doc.documentId));

  const qi = order[position] ?? 0;
  const current = quiz?.questions[qi];
  const total = order.length;
  const isChecked = Boolean(checked[qi]);
  const selected = answers[qi];
  const mult = quiz ? (DIFFICULTY[quiz.difficulty]?.mult ?? 1) : DIFFICULTY[difficulty].mult;
  const runXp = Object.values(xpByQ).reduce((sum, value) => sum + value, 0);

  const level = levelFor(profile.xp);
  const levelPercent = Math.min(
    100,
    ((profile.xp - levelStart(level)) / (levelEnd(level) - levelStart(level))) * 100,
  );
  const overallAccuracy =
    profile.answered > 0 ? Math.round((profile.correct / profile.answered) * 100) : 0;

  const tooManyDocs = selectedDocuments.length > MAX_DOCS;
  const maxBaseXp = Math.round(questionCount * (10 * DIFFICULTY[difficulty].mult + 5));

  /* ----- effects ----- */

  // Cycle the "generating" steps.
  useEffect(() => {
    if (!generating) {
      setGenStep(0);
      return;
    }

    const timer = window.setInterval(
      () => setGenStep((step) => Math.min(step + 1, GEN_STEPS.length - 1)),
      2400,
    );

    return () => window.clearInterval(timer);
  }, [generating]);

  // Start the clock whenever a new question appears.
  useEffect(() => {
    if (phase !== "playing") return;
    startRef.current = Date.now();
    setElapsed(0);
  }, [phase, position]);

  // Tick the visible timer until the answer is checked.
  useEffect(() => {
    if (phase !== "playing" || isChecked) return;

    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startRef.current) / 1000)),
      1000,
    );

    return () => window.clearInterval(timer);
  }, [phase, position, isChecked]);

  // Keyboard: A–D / 1–4 pick an answer, Enter checks / continues.
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /* ----- game actions ----- */

  function startRun(indices: number[]) {
    setOrder(indices);
    setPosition(0);
    setAnswers({});
    setChecked({});
    setXpByQ({});
    setTimeByQ({});
    setEliminated({});
    setLifelineAvailable(true);
    setStreak(0);
    setBestStreak(0);
    setGain(null);
    setResult(null);
    setPhase("playing");
  }

  async function handleGenerate() {
    if (selectedIds.length === 0 || tooManyDocs || generating) return;

    setGenerating(true);
    setError("");

    try {
      const generated = await generateStudyQuiz({
        documentIds: selectedIds,
        questionCount,
        difficulty,
        topic: topic.trim(),
      });

      if (!generated.questions?.length) {
        throw new Error("The server returned a quiz without questions.");
      }

      setQuiz(generated);
      startRun(generated.questions.map((_, index) => index));
    } catch (err: unknown) {
      setError(getApiError(err));
    } finally {
      setGenerating(false);
    }
  }

  function handleSelect(optionIndex: number) {
    if (isChecked || !current) return;
    if (eliminated[qi]?.includes(optionIndex)) return;

    setAnswers((previous) => ({ ...previous, [qi]: optionIndex }));
  }

  function handleLifeline() {
    if (!lifelineAvailable || isChecked || !current) return;

    // Remove two wrong options (never the correct one, never the one already picked).
    const wrongOptions = current.options
      .map((_, index) => index)
      .filter((index) => index !== current.correctAnswerIndex && index !== selected);

    setEliminated((previous) => ({ ...previous, [qi]: wrongOptions.slice(0, 2) }));
    setLifelineAvailable(false);
  }

  function handleCheck() {
    if (selected === undefined || isChecked || !current) return;

    const correct = selected === current.correctAnswerIndex;
    const seconds = Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
    const usedLifeline = (eliminated[qi]?.length ?? 0) > 0;

    let xp = 0;
    let nextStreak = 0;
    let fast = false;

    if (correct) {
      nextStreak = streak + 1;
      fast = seconds <= FAST_SECONDS;

      const base = 10 * mult;
      const streakBonus = Math.min(nextStreak - 1, 5) * 2;
      const speedBonus = fast ? 5 : 0;

      xp = Math.round((base + streakBonus + speedBonus) * (usedLifeline ? 0.5 : 1));
    }

    setStreak(nextStreak);
    setBestStreak((previous) => Math.max(previous, nextStreak));
    setXpByQ((previous) => ({ ...previous, [qi]: xp }));
    setTimeByQ((previous) => ({ ...previous, [qi]: seconds }));
    setChecked((previous) => ({ ...previous, [qi]: true }));
    setGain({ xp, streak: nextStreak, fast, halved: correct && usedLifeline });
  }

  function finishRun() {
    if (!quiz) return;

    const correctCount = order.filter(
      (index) => answers[index] === quiz.questions[index].correctAnswerIndex,
    ).length;

    const accuracy = total ? Math.round((correctCount / total) * 100) : 0;
    const perfect = correctCount === total && total >= 3;
    const perfectBonus = perfect ? 25 : 0;
    const xpGained = runXp + perfectBonus;

    const times = order.map((index) => timeByQ[index] ?? 0);
    const totalTime = times.reduce((sum, value) => sum + value, 0);
    const avgTime = total ? totalTime / total : 0;

    const previousLevel = levelFor(profile.xp);

    const next: Profile = {
      xp: profile.xp + xpGained,
      quizzes: profile.quizzes + 1,
      correct: profile.correct + correctCount,
      answered: profile.answered + total,
      bestStreak: Math.max(profile.bestStreak, bestStreak),
      perfects: profile.perfects + (perfect ? 1 : 0),
      badges: [...profile.badges],
    };

    const unlocked: string[] = [];
    const award = (id: string, condition: boolean) => {
      if (condition && !next.badges.includes(id)) {
        next.badges.push(id);
        unlocked.push(id);
      }
    };

    award("first_quiz", next.quizzes === 1);
    award("flawless", perfect);
    award("on_fire", bestStreak >= 3);
    award("unstoppable", bestStreak >= 5);
    award("speed_demon", total >= 3 && avgTime <= 12);
    award("deep_diver", quiz.difficulty === "hard" && accuracy >= 70);
    award("scholar", next.quizzes >= 10);

    saveProfile(next);
    setProfile(next);

    setResult({
      correctCount,
      accuracy,
      xpGained,
      perfectBonus,
      rank: rankFor(accuracy),
      avgTime,
      totalTime,
      bestStreak,
      newBadges: unlocked,
      leveledUp: levelFor(next.xp) > previousLevel,
      newLevel: levelFor(next.xp),
      missed: order.filter(
        (index) => answers[index] !== quiz.questions[index].correctAnswerIndex,
      ),
    });

    setPhase("results");
  }

  function handleNext() {
    if (!isChecked) return;

    if (position >= total - 1) {
      finishRun();
      return;
    }

    setGain(null);
    setPosition((previous) => previous + 1);
  }

  function handleBackToSetup() {
    setQuiz(null);
    setPhase("setup");
    setError("");
    setResult(null);
  }

  // Always points at the latest closures, so the single key listener never goes stale.
  keyHandlerRef.current = (event) => {
    if (phase !== "playing" || !current) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const target = event.target instanceof HTMLElement ? event.target.tagName : "";
    if (target === "INPUT" || target === "TEXTAREA" || target === "SELECT") return;

    const key = event.key.toLowerCase();
    const letterIndex = key.length === 1 ? "abcd".indexOf(key) : -1;
    const numberIndex = key.length === 1 ? "1234".indexOf(key) : -1;
    const optionIndex = letterIndex >= 0 ? letterIndex : numberIndex;

    if (optionIndex >= 0 && optionIndex < current.options.length) {
      handleSelect(optionIndex);
      return;
    }

    // Enter on a focused button would also click it, so only handle Enter elsewhere.
    if (event.key === "Enter" && target !== "BUTTON") {
      if (isChecked) handleNext();
      else handleCheck();
    }
  };

  /* ----- render ----- */

  return (
    <div className="sq-root">
      <div className="card-header">
        <span className="icon-box">
          <AutoAwesome fontSize="small" />
        </span>
        <div className="cv-head-text">
          <div className="panel-title">AI Study Studio</div>
          <div className="panel-caption">
            Turn your PDFs into quizzes — earn XP, build streaks, level up
          </div>
        </div>
        <span className="ui-pill tone-primary">
          <Bolt sx={{ fontSize: 14 }} />
          Lv {level}
        </span>
      </div>

      <div className="sq-body">
        {/* ================= SETUP ================= */}
        {phase === "setup" && (
          <>
            {/* Player card */}
            <section className="sq-panel sq-profile">
              <div className="sq-level">
                <span className="sq-level-badge">
                  <small>LVL</small>
                  {level}
                </span>

                <div className="sq-level-info">
                  <div className="sq-level-row">
                    <strong>Scholar rank</strong>
                    <span className="ui-muted">
                      {profile.xp - levelStart(level)} / {levelEnd(level) - levelStart(level)} XP
                    </span>
                  </div>
                  <div className="sq-xpbar" role="progressbar" aria-valuenow={Math.round(levelPercent)} aria-valuemin={0} aria-valuemax={100} aria-label="Level progress">
                    <i style={{ width: `${levelPercent}%` }} />
                  </div>
                  <div className="sq-profile-stats">
                    <span><b>{profile.quizzes}</b> quizzes</span>
                    <span><b>{overallAccuracy}%</b> accuracy</span>
                    <span><b>{profile.bestStreak}</b> best streak</span>
                    <span><b>{profile.xp}</b> total XP</span>
                  </div>
                </div>
              </div>

              <div className="sq-badges" aria-label="Achievements">
                {Object.entries(BADGES).map(([id, info]) => {
                  const earned = profile.badges.includes(id);

                  return (
                    <span
                      key={id}
                      className={`sq-badge ${earned ? "earned" : ""}`}
                      title={`${info.label} — ${info.desc}${earned ? "" : " (locked)"}`}
                    >
                      <MilitaryTechOutlined sx={{ fontSize: 17 }} />
                      {info.label}
                    </span>
                  );
                })}
              </div>
            </section>

            {generating ? (
              <section className="sq-panel sq-scan" aria-live="polite">
                <div className="sq-scan-orb">
                  <AutoAwesome />
                </div>
                <h3>Building your quiz…</h3>
                <p className="ui-muted">This usually takes 10–30 seconds.</p>

                <ol className="sq-scan-steps">
                  {GEN_STEPS.map((label, index) => (
                    <li
                      key={label}
                      className={index < genStep ? "done" : index === genStep ? "active" : ""}
                    >
                      <span>
                        {index < genStep ? (
                          <CheckCircleOutlined sx={{ fontSize: 17 }} />
                        ) : index === genStep ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : null}
                      </span>
                      {label}
                    </li>
                  ))}
                </ol>
              </section>
            ) : (
              <>
                {/* Loadout */}
                <section className="sq-panel">
                  <div className="sq-panel-title">
                    <QuizOutlined sx={{ fontSize: 19 }} />
                    Quiz loadout
                  </div>

                  <label className="sq-field">
                    <span className="ui-label">Topic (optional)</span>
                    <input
                      className="sq-input"
                      value={topic}
                      maxLength={200}
                      onChange={(event) => setTopic(event.target.value)}
                      placeholder="e.g. Large Language Models — leave empty for a general quiz"
                    />
                  </label>

                  <div className="sq-field">
                    <span className="ui-label">Questions</span>
                    <div className="sq-counts" role="group" aria-label="Number of questions">
                      {QUESTION_COUNTS.map((count) => (
                        <button
                          key={count}
                          type="button"
                          className={`sq-count ${questionCount === count ? "active" : ""}`}
                          aria-pressed={questionCount === count}
                          onClick={() => setQuestionCount(count)}
                        >
                          {count}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sq-field">
                    <span className="ui-label">Difficulty</span>
                    <div className="sq-diffs" role="group" aria-label="Difficulty">
                      {(Object.keys(DIFFICULTY) as Difficulty[]).map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`sq-diff ${id} ${difficulty === id ? "active" : ""}`}
                          aria-pressed={difficulty === id}
                          onClick={() => setDifficulty(id)}
                        >
                          <b>{DIFFICULTY[id].label}</b>
                          <small>{DIFFICULTY[id].desc}</small>
                          <span className="sq-diff-mult">×{DIFFICULTY[id].mult} XP</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sq-reward">
                    <Bolt sx={{ fontSize: 17 }} />
                    Up to <b>{maxBaseXp} XP</b> + streak bonuses · +25 XP for a perfect score
                  </div>
                </section>

                {/* Sources */}
                <section className="sq-panel">
                  <div className="sq-panel-title">
                    <PictureAsPdf sx={{ fontSize: 19 }} />
                    Quiz sources
                    <span className="ui-pill tone-primary">{selectedDocuments.length}</span>
                  </div>

                  {loadingDocuments ? (
                    <p className="ui-muted">Loading documents…</p>
                  ) : selectedDocuments.length === 0 ? (
                    <p className="ui-muted">
                      {documents.length === 0
                        ? "Upload PDFs in the Documents tab to get started."
                        : "No PDFs selected — add at least one below."}
                    </p>
                  ) : (
                    <div className="sq-docs">
                      {selectedDocuments.map((doc) => (
                        <div className="sq-doc" key={doc.documentId}>
                          <PictureAsPdf sx={{ fontSize: 18 }} />
                          <span title={doc.fileName}>{doc.fileName}</span>

                          {onToggleDocument && (
                            <button
                              type="button"
                              className="sq-doc-x"
                              title="Remove from this quiz"
                              aria-label={`Remove ${doc.fileName} from this quiz`}
                              onClick={() => onToggleDocument(doc.documentId)}
                            >
                              <Close sx={{ fontSize: 16 }} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {tooManyDocs && (
                    <div className="sq-error" role="alert">
                      A quiz can use at most {MAX_DOCS} PDFs — remove {selectedDocuments.length - MAX_DOCS} to continue.
                    </div>
                  )}

                  {onToggleDocument && availableDocuments.length > 0 && (
                    <div className="sq-add-block">
                      <span className="ui-label">Add from library</span>
                      <div className="sq-add-list">
                        {availableDocuments.map((doc) => (
                          <button
                            key={doc.documentId}
                            type="button"
                            className="sq-add"
                            title={`Add ${doc.fileName}`}
                            onClick={() => onToggleDocument(doc.documentId)}
                          >
                            <Add sx={{ fontSize: 15 }} />
                            <span>{doc.fileName}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {onToggleDocument && (
                    <p className="sq-hint">
                      Removing a PDF here also deselects it in the Documents tab. It stays in your library.
                    </p>
                  )}
                </section>

                {error && (
                  <div className="sq-error" role="alert">
                    {error}
                  </div>
                )}

                <button
                  type="button"
                  className="ui-btn ui-btn-primary sq-generate"
                  onClick={() => void handleGenerate()}
                  disabled={
                    loadingDocuments || selectedDocuments.length === 0 || tooManyDocs
                  }
                >
                  <AutoAwesome fontSize="small" />
                  Start quiz
                </button>
              </>
            )}
          </>
        )}

        {/* ================= PLAYING ================= */}
        {phase === "playing" && quiz && current && (
          <section className="sq-panel sq-play">
            <div className="sq-hud">
              <div className="sq-hud-left">
                <button type="button" className="ui-btn ui-btn-sm" onClick={handleBackToSetup}>
                  <ArrowBack sx={{ fontSize: 16 }} />
                  Quit
                </button>
                <div className="sq-hud-title">
                  <div className="panel-title">{quiz.title}</div>
                  <div className="panel-caption">
                    {DIFFICULTY[quiz.difficulty]?.label ?? quiz.difficulty} · ×{mult} XP
                  </div>
                </div>
              </div>

              <div className="sq-hud-stats">
                <span className={`sq-chip streak ${streak >= 3 ? "hot" : ""}`} title="Answer streak">
                  <LocalFireDepartment sx={{ fontSize: 17 }} />
                  {streak}
                </span>
                <span className="sq-chip xp" title="XP this run">
                  <Bolt sx={{ fontSize: 17 }} />
                  {runXp} XP
                </span>
                <span
                  className={`sq-chip time ${!isChecked && elapsed <= FAST_SECONDS ? "fast" : ""}`}
                  title={`Answer within ${FAST_SECONDS}s for a speed bonus`}
                >
                  <TimerOutlined sx={{ fontSize: 17 }} />
                  {isChecked ? (timeByQ[qi] ?? 0) : elapsed}s
                </span>
              </div>
            </div>

            <div
              className="sq-pips"
              role="progressbar"
              aria-label="Quiz progress"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={position + 1}
            >
              {order.map((index, pos) => {
                const done = checked[index];
                const ok = done && answers[index] === quiz.questions[index].correctAnswerIndex;

                return (
                  <span
                    key={pos}
                    className={`sq-pip ${pos === position ? "current" : ""} ${done ? (ok ? "ok" : "bad") : ""}`}
                  />
                );
              })}
            </div>

            <div className="sq-qmeta">
              <span className="sq-qnum">
                QUESTION {String(position + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
              </span>

              <button
                type="button"
                className="ui-btn ui-btn-sm sq-lifeline"
                onClick={handleLifeline}
                disabled={!lifelineAvailable || isChecked}
                title="Remove two wrong answers (halves the XP for this question)"
              >
                <LightbulbOutlined sx={{ fontSize: 16 }} />
                50/50 · {lifelineAvailable ? "1 left" : "used"}
              </button>
            </div>

            <h2 className="sq-qtext">{current.question}</h2>

            <div className="sq-options" role="group" aria-label="Answer options">
              {current.options.map((option, optionIndex) => {
                const isSelected = selected === optionIndex;
                const isCorrect = optionIndex === current.correctAnswerIndex;
                const isEliminated = eliminated[qi]?.includes(optionIndex) ?? false;

                let className = "sq-option";
                if (isSelected) className += " selected";
                if (isEliminated) className += " eliminated";
                if (isChecked && isCorrect) className += " correct";
                else if (isChecked && isSelected && !isCorrect) className += " incorrect";

                return (
                  <button
                    type="button"
                    key={`${qi}-${optionIndex}`}
                    className={className}
                    onClick={() => handleSelect(optionIndex)}
                    disabled={isChecked || isEliminated}
                    aria-pressed={isSelected}
                  >
                    <span className="sq-key">{String.fromCharCode(65 + optionIndex)}</span>
                    <span className="sq-option-text">{option}</span>
                    {isChecked && isCorrect && <CheckCircleOutlined className="sq-option-icon" />}
                    {isChecked && isSelected && !isCorrect && <CancelOutlined className="sq-option-icon" />}
                  </button>
                );
              })}
            </div>

            {isChecked && (
              <div
                className={`sq-feedback ${selected === current.correctAnswerIndex ? "ok" : "bad"}`}
                role="status"
              >
                <div className="sq-feedback-head">
                  {selected === current.correctAnswerIndex ? (
                    <CheckCircleOutlined />
                  ) : (
                    <CancelOutlined />
                  )}
                  <strong>
                    {selected === current.correctAnswerIndex ? "Correct!" : "Not quite — streak reset"}
                  </strong>

                  {gain && gain.xp > 0 && <span className="sq-xp-pop">+{gain.xp} XP</span>}
                </div>

                {gain && gain.xp > 0 && (
                  <div className="sq-tags">
                    {gain.streak >= 2 && (
                      <span className="ui-pill tone-amber">
                        <LocalFireDepartment sx={{ fontSize: 13 }} />
                        {gain.streak} streak bonus
                      </span>
                    )}
                    {gain.fast && (
                      <span className="ui-pill tone-accent">
                        <Bolt sx={{ fontSize: 13 }} />
                        Speed bonus
                      </span>
                    )}
                    {gain.halved && <span className="ui-pill tone-muted">50/50 used · half XP</span>}
                  </div>
                )}

                <p>{current.explanation}</p>

                {current.sources?.length > 0 && (
                  <div className="sq-sources">
                    <span className="ui-label">Based on your documents</span>
                    {current.sources.map((source) => (
                      <div className="sq-source" key={`${source.documentId}-${source.sourceNumber}`}>
                        <PictureAsPdf sx={{ fontSize: 16 }} />
                        <span>
                          {source.fileName}
                          {source.pageNumber != null ? ` · Page ${source.pageNumber}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="sq-footer">
              <span className="sq-keys">A–D answer · Enter {isChecked ? "continue" : "check"}</span>

              {!isChecked ? (
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  onClick={handleCheck}
                  disabled={selected === undefined}
                >
                  Lock in answer
                </button>
              ) : (
                <button type="button" className="ui-btn ui-btn-primary" onClick={handleNext}>
                  {position >= total - 1 ? "See results" : "Next question"}
                  <ArrowForward sx={{ fontSize: 17 }} />
                </button>
              )}
            </div>
          </section>
        )}

        {/* ================= RESULTS ================= */}
        {phase === "results" && quiz && result && (
          <section className="sq-panel sq-results">
            {result.accuracy >= 70 && (
              <div className="sq-confetti" aria-hidden="true">
                {CONFETTI.map((piece, index) => (
                  <span
                    key={index}
                    style={
                      {
                        "--x": `${piece.x}px`,
                        "--d": `${piece.duration}s`,
                        "--delay": `${piece.delay}s`,
                        "--c": piece.color,
                      } as CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            <p className="sq-eyebrow">QUIZ COMPLETE</p>

            <div className="sq-ring">
              <svg viewBox="0 0 100 100" className="sq-ring-svg" aria-hidden="true">
                <defs>
                  <linearGradient id="sq-ring-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#22d3ee" />
                  </linearGradient>
                </defs>
                <circle className="sq-ring-bg" cx="50" cy="50" r="44" />
                <circle
                  className="sq-ring-fg"
                  cx="50"
                  cy="50"
                  r="44"
                  stroke="url(#sq-ring-grad)"
                  strokeDasharray={2 * Math.PI * 44}
                  strokeDashoffset={2 * Math.PI * 44 * (1 - result.accuracy / 100)}
                />
              </svg>

              <div className="sq-ring-center">
                <span className={`sq-rank rank-${result.rank}`}>{result.rank}</span>
                <small>{result.accuracy}%</small>
              </div>
            </div>

            <h2 className="sq-result-title">{RANK_TEXT[result.rank]}</h2>
            <p className="ui-muted">{quiz.title}</p>

            {result.leveledUp && (
              <div className="sq-levelup">
                <Bolt /> Level up! You reached level {result.newLevel}
              </div>
            )}

            <div className="ui-stats sq-result-stats">
              <div className="ui-stat" style={{ ["--tone" as string]: "var(--green)" }}>
                <span className="ui-stat-label">Correct</span>
                <span className="ui-stat-value">
                  {result.correctCount}/{total}
                </span>
              </div>
              <div className="ui-stat" style={{ ["--tone" as string]: "var(--primary)" }}>
                <span className="ui-stat-label">XP earned</span>
                <span className="ui-stat-value">+{result.xpGained}</span>
                {result.perfectBonus > 0 && (
                  <span className="ui-stat-foot">incl. +{result.perfectBonus} perfect bonus</span>
                )}
              </div>
              <div className="ui-stat" style={{ ["--tone" as string]: "var(--amber)" }}>
                <span className="ui-stat-label">Best streak</span>
                <span className="ui-stat-value">{result.bestStreak}</span>
              </div>
              <div className="ui-stat">
                <span className="ui-stat-label">Avg time</span>
                <span className="ui-stat-value sq-small-value">
                  {formatDurationMs(result.avgTime * 1000)}
                </span>
                <span className="ui-stat-foot">{formatDurationMs(result.totalTime * 1000)} total</span>
              </div>
            </div>

            {result.newBadges.length > 0 && (
              <div className="sq-newbadges">
                <span className="ui-label">Achievements unlocked</span>
                <div>
                  {result.newBadges.map((id) => (
                    <span key={id} className="sq-badge earned pop" title={BADGES[id]?.desc}>
                      <EmojiEventsOutlined sx={{ fontSize: 17 }} />
                      {BADGES[id]?.label ?? id}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="sq-review">
              <div className="sq-review-head">Answer review</div>

              {order.map((index, pos) => {
                const question = quiz.questions[index];
                const correct = answers[index] === question.correctAnswerIndex;

                return (
                  <div className="sq-review-item" key={index}>
                    <span className={`sq-review-status ${correct ? "ok" : "bad"}`}>
                      {correct ? <CheckCircleOutlined /> : <CancelOutlined />}
                    </span>

                    <div className="sq-review-main">
                      <strong>
                        {pos + 1}. {question.question}
                      </strong>
                      <p>Your answer: {question.options[answers[index]] ?? "Not answered"}</p>
                      {!correct && (
                        <p className="sq-correct-answer">
                          Correct answer: {question.options[question.correctAnswerIndex]}
                        </p>
                      )}
                    </div>

                    <div className="sq-review-meta">
                      <span className="ui-pill tone-primary">+{xpByQ[index] ?? 0} XP</span>
                      <span className="ui-pill tone-muted">{timeByQ[index] ?? 0}s</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="sq-actions">
              {result.missed.length > 0 && (
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  onClick={() => startRun(result.missed)}
                >
                  <Replay sx={{ fontSize: 17 }} />
                  Retry missed ({result.missed.length})
                </button>
              )}

              <button
                type="button"
                className={`ui-btn ${result.missed.length === 0 ? "ui-btn-primary" : ""}`}
                onClick={() => startRun(quiz.questions.map((_, index) => index))}
              >
                <Replay sx={{ fontSize: 17 }} />
                Play again
              </button>

              <button type="button" className="ui-btn" onClick={handleBackToSetup}>
                <RestartAlt sx={{ fontSize: 17 }} />
                New quiz
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}