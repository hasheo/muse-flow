"use client";

import Link from "next/link";
import { ArrowLeft, Trophy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { CategoryFilterPicker } from "@/components/quiz/category-filter-picker";
import { QuizGameplayScreen } from "@/components/quiz/quiz-gameplay-screen";
import type { Track } from "@/lib/catalog";
import {
  DEFAULT_QUIZ_DIFFICULTY,
  getQuizDifficultyLabel,
  getSnippetDurationSeconds,
  pickSnippetStart,
  coerceQuizDifficulty,
  type QuizDifficulty,
} from "@/lib/quiz-difficulty";
import {
  DEFAULT_QUIZ_ANSWER_MODE,
  getQuizAnswerModeLabel,
  coerceQuizAnswerMode,
  type QuizAnswerMode,
} from "@/lib/quiz-answer-mode";
import { DEFAULT_QUESTIONS, MIN_QUESTIONS } from "@/lib/category-filter";
import { useQuizTimers } from "@/hooks/use-quiz-timers";
import { useQuizPlayers } from "@/hooks/use-quiz-players";
import { useQuizSnippetPlayback } from "@/hooks/use-quiz-snippet-playback";
import { usePlayerStore } from "@/store/player-store";
import { isQuizAnswerCorrect } from "@/lib/quiz-text";
import { shuffleTracks, buildMultipleChoiceOptions } from "@/lib/quiz-utils";
import {
  fetchCategoryCount,
  fetchCategoryFacets,
  fetchCategoryLeaderboard,
  startCategoryQuiz,
  submitCategoryAttempt,
} from "@/lib/quiz-api";
import type {
  CategoryFacets,
  CategoryFilterInput,
  CategoryLeaderboardResponse,
  QuestionReview,
} from "@/lib/quiz-types";

type Phase = "setup" | "playing" | "answering" | "revealed" | "finished";

function computeStreak(entries: (QuestionReview | undefined)[], uptoIndex: number) {
  let streak = 0;
  for (let i = uptoIndex; i >= 0; i--) {
    if (entries[i]?.isCorrect) streak++;
    else break;
  }
  return streak;
}

export function CategoryPlayView() {
  const setPlaying = usePlayerStore((state) => state.setPlaying);

  // Setup state
  const [facets, setFacets] = useState<CategoryFacets | undefined>(undefined);
  const [filter, setFilter] = useState<CategoryFilterInput>({});
  const [difficulty, setDifficulty] = useState<QuizDifficulty>(DEFAULT_QUIZ_DIFFICULTY);
  const [answerMode, setAnswerMode] = useState<QuizAnswerMode>(DEFAULT_QUIZ_ANSWER_MODE);
  const [questionCount, setQuestionCount] = useState(DEFAULT_QUESTIONS);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  // Gameplay state
  const [phase, setPhase] = useState<Phase>("setup");
  const [quizTracks, setQuizTracks] = useState<Track[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [timeLeft, setTimeLeft] = useState(15);
  const [answerInput, setAnswerInput] = useState("");
  const [lastResult, setLastResult] = useState<null | boolean>(null);
  const [multipleChoiceOptions, setMultipleChoiceOptions] = useState<string[]>([]);
  const [reviewEntries, setReviewEntries] = useState<QuestionReview[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<CategoryLeaderboardResponse | null>(null);

  const isFinishingRef = useRef(false);

  const { clearTimers, cancelPendingSnippetStart, pendingSnippetStartRef, snippetTimeoutRef, answerIntervalRef } = useQuizTimers();
  const { mainPlayerRef, mainContainerRef, preloadPlayerRef, preloadReadyRef, preloadContainerRef, stopQuizAudio } = useQuizPlayers({ pendingSnippetStartRef, cancelPendingSnippetStart });
  const { playSnippet, preloadTrackMetadata } = useQuizSnippetPlayback({ mainPlayerRef, preloadPlayerRef, preloadReadyRef, pendingSnippetStartRef, cancelPendingSnippetStart });

  const currentTrack = quizTracks[currentIndex] ?? null;
  const snippetDurationSeconds = getSnippetDurationSeconds(difficulty);

  // Load facets once.
  useEffect(() => {
    let cancelled = false;
    fetchCategoryFacets()
      .then((data) => { if (!cancelled) setFacets(data); })
      .catch((error: unknown) => { if (!cancelled) setErrorMessage(error instanceof Error ? error.message : "Failed to load categories."); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setPlaying(false);
  }, [setPlaying]);

  useEffect(() => {
    return () => {
      clearTimers();
      stopQuizAudio();
      cancelPendingSnippetStart("Snippet playback cancelled.");
    };
  }, [clearTimers, stopQuizAudio, cancelPendingSnippetStart]);

  // Debounced live match count whenever the filter changes (setup phase only).
  const filterKeyDeps = JSON.stringify(filter);
  const countReqRef = useRef(0);
  useEffect(() => {
    if (phase !== "setup") return;
    const reqId = ++countReqRef.current;
    setMatchCount(null);
    const timeout = setTimeout(() => {
      fetchCategoryCount(filter)
        .then((count) => {
          if (reqId === countReqRef.current) setMatchCount(count);
        })
        .catch(() => {
          if (reqId === countReqRef.current) setMatchCount(0);
        });
    }, 250);
    return () => clearTimeout(timeout);
  }, [filterKeyDeps, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (matchCount != null && questionCount > Math.max(MIN_QUESTIONS, matchCount)) {
      setQuestionCount(Math.max(MIN_QUESTIONS, matchCount));
    }
  }, [matchCount, questionCount]);

  const submitAnswer = useCallback(
    (value: string, track: Track, questionIndex: number) => {
      clearTimers();
      stopQuizAudio();
      const isCorrect = isQuizAnswerCorrect(value, track.title);
      if (isCorrect) setScore((prev) => prev + 1);
      setReviewEntries((prev) => {
        const next = [...prev];
        next[questionIndex] = {
          trackId: track.id,
          questionNumber: questionIndex + 1,
          correctAnswer: track.title,
          userAnswer: value.trim(),
          isCorrect,
        };
        return next;
      });
      setMultipleChoiceOptions([]);
      setLastResult(isCorrect);
      setPhase("revealed");
    },
    [clearTimers, stopQuizAudio],
  );

  const runQuestion = useCallback(
    async (index: number, tracksPool: Track[]) => {
      const track = tracksPool[index];
      if (!track) {
        setPhase("finished");
        clearTimers();
        stopQuizAudio();
        return;
      }
      clearTimers();
      stopQuizAudio();
      setCurrentIndex(index);
      setAnswerInput("");
      setMultipleChoiceOptions([]);
      setLastResult(null);
      setErrorMessage(null);
      setPhase("playing");

      if (answerMode === "multiple_choice") {
        setMultipleChoiceOptions(buildMultipleChoiceOptions(track, tracksPool));
      }

      const snippetStart = pickSnippetStart(track.duration, snippetDurationSeconds);
      try {
        await playSnippet(track, snippetStart);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Failed to play quiz snippet.");
        setPhase("finished");
        return;
      }
      preloadTrackMetadata(tracksPool[index + 1] ?? null);

      setTimeLeft(15);
      answerIntervalRef.current = setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            submitAnswer("", track, index);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      snippetTimeoutRef.current = setTimeout(() => {
        stopQuizAudio();
        setPhase((current) => (current === "playing" ? "answering" : current));
      }, snippetDurationSeconds * 1000);
    },
    [answerIntervalRef, answerMode, clearTimers, playSnippet, preloadTrackMetadata, snippetDurationSeconds, snippetTimeoutRef, stopQuizAudio, submitAnswer],
  );

  const startQuiz = useCallback(async () => {
    if (isStarting) return;
    setIsStarting(true);
    setErrorMessage(null);
    try {
      const response = await startCategoryQuiz({ filter, difficulty, answerMode, questionCount });
      const shuffled = shuffleTracks(response.tracks);
      setToken(response.token);
      setQuizTracks(shuffled);
      setScore(0);
      setReviewEntries([]);
      setLeaderboard(null);
      await runQuestion(0, shuffled);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to start category quiz.");
      setPhase("setup");
    } finally {
      setIsStarting(false);
    }
  }, [answerMode, difficulty, filter, isStarting, questionCount, runQuestion]);

  const nextQuestion = async () => {
    const nextIndex = currentIndex + 1;
    if (nextIndex >= quizTracks.length) {
      await finishQuiz();
      return;
    }
    await runQuestion(nextIndex, quizTracks);
  };

  const finishQuiz = async () => {
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    try {
      clearTimers();
      stopQuizAudio();
      const answers = quizTracks.map((track, index) => ({
        trackId: track.id,
        userAnswer: reviewEntries[index]?.userAnswer?.trim() ?? "",
      }));
      try {
        if (!token) throw new Error("Quiz session invalid. Please restart.");
        await submitCategoryAttempt({ token, answers });
        const board = await fetchCategoryLeaderboard({ filter, difficulty, answerMode, totalQuestions: quizTracks.length });
        setLeaderboard(board);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Failed to save attempt.");
      }
      setPhase("finished");
    } finally {
      isFinishingRef.current = false;
    }
  };

  const backToSetup = () => {
    clearTimers();
    stopQuizAudio();
    setPhase("setup");
    setQuizTracks([]);
    setToken(null);
    setCurrentIndex(0);
    setLastResult(null);
    setErrorMessage(null);
  };

  const streak =
    phase === "revealed"
      ? computeStreak(reviewEntries, currentIndex)
      : computeStreak(reviewEntries, currentIndex - 1);

  return (
    <div className="relative flex w-full flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between px-4 pt-2 sm:px-8">
        <Link
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/60 transition hover:text-white"
          href="/quiz"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to lobby
        </Link>
      </div>

      {phase === "setup" ? (
        <>
          <CategoryFilterPicker
            answerMode={answerMode}
            difficulty={difficulty}
            facets={facets}
            filter={filter}
            isStarting={isStarting}
            matchCount={matchCount}
            onAnswerModeChange={setAnswerMode}
            onDifficultyChange={setDifficulty}
            onFilterChange={setFilter}
            onQuestionCountChange={setQuestionCount}
            onStart={() => void startQuiz()}
            questionCount={questionCount}
          />
          {errorMessage ? (
            <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-8">
              <ErrorState compact message={errorMessage} />
            </div>
          ) : null}
        </>
      ) : null}

      {phase !== "finished" && phase !== "setup" && currentTrack ? (
        <QuizGameplayScreen
          answerInput={answerInput}
          answerMode={answerMode}
          isLastQuestion={currentIndex + 1 >= quizTracks.length}
          lastResult={lastResult}
          multipleChoiceOptions={multipleChoiceOptions}
          onAnswerInputChange={setAnswerInput}
          onNext={() => void nextQuestion()}
          onSelectMultipleChoice={(option) => submitAnswer(option, currentTrack, currentIndex)}
          onSubmitTypedAnswer={() => submitAnswer(answerInput, currentTrack, currentIndex)}
          phase={phase}
          questionNumber={currentIndex + 1}
          revealTrack={phase === "revealed" ? currentTrack : null}
          score={score}
          snippetDurationSeconds={snippetDurationSeconds}
          streak={streak}
          timeLeft={timeLeft}
          totalQuestions={quizTracks.length}
        />
      ) : null}

      {phase === "finished" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-16 pt-6 sm:px-8">
          <div className="rounded-3xl border border-cyan-300/20 bg-gradient-to-br from-cyan-500/15 via-black/50 to-fuchsia-500/15 p-6 text-center sm:p-10">
            <Trophy className="mx-auto h-10 w-10 text-amber-300" />
            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.3em] text-white/60">Final score</p>
            <p className="mt-1 text-5xl font-black tracking-tight text-white sm:text-6xl">
              {score}
              <span className="text-2xl text-white/40 sm:text-3xl">/{quizTracks.length}</span>
            </p>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Leaderboard</p>
              <div className="mt-3 space-y-1 text-sm">
                {(leaderboard?.leaderboard ?? []).length ? (
                  (leaderboard?.leaderboard ?? []).map((attempt, index) => (
                    <p className="text-white/80" key={`${attempt.userId}-${attempt.createdAt}`}>
                      #{index + 1} {attempt.userName ?? "Unknown"} • {attempt.score}/{attempt.totalQuestions} •{" "}
                      {getQuizDifficultyLabel(coerceQuizDifficulty(attempt.difficulty))}
                    </p>
                  ))
                ) : (
                  <p className="text-white/50">Be the first to set a score for this filter!</p>
                )}
              </div>
            </div>
            <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Your history</p>
              <div className="mt-3 space-y-1 text-sm">
                {(leaderboard?.userHistory ?? []).length ? (
                  (leaderboard?.userHistory ?? []).map((attempt) => (
                    <p className="text-white/80" key={attempt.id}>
                      {attempt.score}/{attempt.totalQuestions} •{" "}
                      {getQuizDifficultyLabel(coerceQuizDifficulty(attempt.difficulty))} •{" "}
                      {getQuizAnswerModeLabel(coerceQuizAnswerMode(attempt.answerMode))}
                    </p>
                  ))
                ) : (
                  <p className="text-white/50">No previous attempts.</p>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button className="h-12 rounded-2xl px-6 font-bold" onClick={backToSetup} type="button">
              New category quiz
            </Button>
            <Link href="/quiz">
              <Button className="h-12 rounded-2xl px-6 font-bold" type="button" variant="ghost">
                Back to lobby
              </Button>
            </Link>
          </div>
        </div>
      ) : null}

      {errorMessage && phase !== "setup" ? (
        <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-8">
          <ErrorState compact message={errorMessage} />
        </div>
      ) : null}

      <div aria-hidden className="pointer-events-none absolute -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0" ref={mainContainerRef} />
      <div aria-hidden className="pointer-events-none absolute -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0" ref={preloadContainerRef} />
    </div>
  );
}
