"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  QUIZ_DIFFICULTY_OPTIONS,
  type QuizDifficulty,
} from "@/lib/quiz-difficulty";
import {
  QUIZ_ANSWER_MODE_OPTIONS,
  type QuizAnswerMode,
} from "@/lib/quiz-answer-mode";
import { MIN_QUESTIONS, MIN_TRACKS_TO_START } from "@/lib/category-filter";
import type { CategoryFacets, CategoryFilterInput } from "@/lib/quiz-types";

type Props = {
  facets: CategoryFacets | undefined;
  filter: CategoryFilterInput;
  onFilterChange: (next: CategoryFilterInput) => void;
  difficulty: QuizDifficulty;
  onDifficultyChange: (value: QuizDifficulty) => void;
  answerMode: QuizAnswerMode;
  onAnswerModeChange: (value: QuizAnswerMode) => void;
  questionCount: number;
  onQuestionCountChange: (value: number) => void;
  matchCount: number | null;
  isStarting: boolean;
  onStart: () => void;
};

function Chips({
  label,
  values,
  selected,
  onSelect,
}: {
  label: string;
  values: { value: string; count: number }[];
  selected: string | undefined;
  onSelect: (value: string | undefined) => void;
}) {
  if (!values.length) return null;
  return (
    <div>
      <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">{label}</p>
      <div className="flex flex-wrap gap-2">
        <button
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
            selected === undefined ? "border-lime-400/70 bg-lime-400/20 text-lime-100" : "border-white/15 bg-white/5 text-white/70 hover:border-white/30"
          }`}
          onClick={() => onSelect(undefined)}
          type="button"
        >
          Any
        </button>
        {values.map((entry) => (
          <button
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              selected === entry.value ? "border-lime-400/70 bg-lime-400/20 text-lime-100" : "border-white/15 bg-white/5 text-white/70 hover:border-white/30"
            }`}
            key={entry.value}
            onClick={() => onSelect(entry.value)}
            type="button"
          >
            {entry.value} <span className="text-white/40">({entry.count})</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function CategoryFilterPicker({
  facets,
  filter,
  onFilterChange,
  difficulty,
  onDifficultyChange,
  answerMode,
  onAnswerModeChange,
  questionCount,
  onQuestionCountChange,
  matchCount,
  isStarting,
  onStart,
}: Props) {
  const canStart = matchCount != null && matchCount >= MIN_TRACKS_TO_START && !isStarting;
  const maxQuestions = matchCount ?? MIN_QUESTIONS;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-8 sm:px-8">
      <div className="space-y-1 text-center">
        <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-cyan-300">Category mode</p>
        <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">Pick a vibe</h1>
        <p className="text-sm text-white/60">Filter the catalog, choose how many songs, then play.</p>
      </div>

      <div className="space-y-5 rounded-3xl border border-white/10 bg-black/40 p-5 sm:p-6">
        <Chips label="Category" values={facets?.categories ?? []} selected={filter.category} onSelect={(value) => onFilterChange({ ...filter, category: value })} />
        <Chips label="Genre" values={facets?.genres ?? []} selected={filter.genre} onSelect={(value) => onFilterChange({ ...filter, genre: value })} />
        <Chips label="Country" values={facets?.countries ?? []} selected={filter.country} onSelect={(value) => onFilterChange({ ...filter, country: value })} />

        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Year range</p>
          <div className="flex items-center gap-2">
            <Input
              inputMode="numeric"
              onChange={(event) => onFilterChange({ ...filter, yearFrom: event.target.value ? Number(event.target.value) : undefined })}
              placeholder={facets?.years.min ? String(facets.years.min) : "From"}
              type="number"
              value={filter.yearFrom ?? ""}
            />
            <span className="text-white/40">—</span>
            <Input
              inputMode="numeric"
              onChange={(event) => onFilterChange({ ...filter, yearTo: event.target.value ? Number(event.target.value) : undefined })}
              placeholder={facets?.years.max ? String(facets.years.max) : "To"}
              type="number"
              value={filter.yearTo ?? ""}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-4 rounded-3xl border border-white/10 bg-black/40 p-5 sm:grid-cols-2 sm:p-6">
        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Difficulty</p>
          <div className="grid grid-cols-2 gap-2">
            {QUIZ_DIFFICULTY_OPTIONS.map((option) => (
              <button
                className={`rounded-2xl border px-3 py-2 text-sm font-bold transition ${
                  difficulty === option.value ? "border-lime-400/70 bg-lime-400/20 text-lime-100" : "border-white/15 bg-white/5 text-white/80 hover:border-white/30"
                }`}
                key={option.value}
                onClick={() => onDifficultyChange(option.value)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Answer mode</p>
          <div className="grid grid-cols-1 gap-2">
            {QUIZ_ANSWER_MODE_OPTIONS.map((option) => (
              <button
                className={`rounded-2xl border px-3 py-2 text-sm font-bold transition ${
                  answerMode === option.value ? "border-lime-400/70 bg-lime-400/20 text-lime-100" : "border-white/15 bg-white/5 text-white/80 hover:border-white/30"
                }`}
                key={option.value}
                onClick={() => onAnswerModeChange(option.value)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-3xl border border-white/10 bg-black/40 p-5 sm:p-6">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Number of songs</p>
          <p className="text-sm font-bold text-white">{questionCount}</p>
        </div>
        <input
          className="mt-3 w-full accent-lime-400"
          disabled={matchCount == null || matchCount < MIN_TRACKS_TO_START}
          max={Math.max(MIN_QUESTIONS, maxQuestions)}
          min={MIN_QUESTIONS}
          onChange={(event) => onQuestionCountChange(Number(event.target.value))}
          type="range"
          value={Math.min(questionCount, Math.max(MIN_QUESTIONS, maxQuestions))}
        />
        <p className="mt-2 text-xs text-white/50">
          {matchCount == null
            ? "Counting matching tracks…"
            : matchCount < MIN_TRACKS_TO_START
              ? `Only ${matchCount} tracks match — need at least ${MIN_TRACKS_TO_START}. Broaden your filter.`
              : `▣ ${matchCount} tracks match · up to ${matchCount} songs`}
        </p>
      </div>

      <Button className="h-14 rounded-2xl text-base font-black" disabled={!canStart} onClick={onStart} type="button">
        {isStarting ? "Starting…" : "Start category quiz"}
      </Button>
    </div>
  );
}
