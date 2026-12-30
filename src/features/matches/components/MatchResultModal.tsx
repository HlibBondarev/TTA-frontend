import React, { useState } from "react";
import { useAppDispatch, useAppSelector } from "../../../hooks/hooks";
import { resetMatchState } from "../store/matchSlice";
import { navigateToMyMatches } from "../../../store/slices/navigationSlice";
import { MatchReportModal } from "./MatchReportModal";
import {
  useMatchResultForm,
  type FinalizedMatchContext,
} from "../hooks/useMatchResultForm";
import { RECORDED_RESULT_NOTE } from "../utils/matchResultHelpers";

export interface MatchResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const STEPPER_BUTTON_CLASS =
  "w-10 h-10 bg-gray-800 hover:bg-gray-700 active:bg-gray-600 disabled:opacity-40 text-white font-black text-lg rounded-lg transition-colors border border-gray-700";

interface ScoreFieldProps {
  inputId: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onStep: (delta: number) => void;
}

const ScoreField: React.FC<ScoreFieldProps> = ({
  inputId,
  label,
  value,
  disabled,
  onChange,
  onStep,
}) => (
  <div className="space-y-1">
    <label
      htmlFor={inputId}
      className="block text-[10px] uppercase font-bold text-gray-400"
    >
      {label} <span className="text-red-500">*</span>
    </label>
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onStep(-1)}
        disabled={disabled}
        className={STEPPER_BUTTON_CLASS}
      >
        -
      </button>
      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="flex-1 h-10 bg-gray-950 border border-gray-800 rounded-lg text-center font-mono font-bold text-base text-emerald-400 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
      />
      <button
        type="button"
        onClick={() => onStep(1)}
        disabled={disabled}
        className={STEPPER_BUTTON_CLASS}
      >
        +
      </button>
    </div>
  </div>
);

interface TemperatureFieldProps {
  value: string;
  isValid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}

const TemperatureField: React.FC<TemperatureFieldProps> = ({
  value,
  isValid,
  disabled,
  onChange,
}) => {
  const borderClass = isValid
    ? "border-gray-800 focus:border-emerald-500"
    : "border-red-600 focus:border-red-500";

  return (
    <div className="space-y-1">
      <label
        htmlFor="temperature-input"
        className="block text-[10px] uppercase font-bold text-gray-400"
      >
        Temperature (°C) <span className="text-gray-500">(Optional)</span>
      </label>
      <input
        id="temperature-input"
        type="text"
        inputMode="decimal"
        placeholder="e.g., 26.5"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`w-full h-10 bg-gray-950 border rounded-lg px-3 text-center font-mono text-sm text-gray-200 focus:outline-none disabled:opacity-50 ${borderClass}`}
      />
      {!isValid && (
        <span className="block text-[9px] text-red-400 text-center">
          Enter a valid numeric temperature value.
        </span>
      )}
    </div>
  );
};

interface ResultLookupErrorAlertProps {
  message: string;
  onRetry: () => void;
}

const ResultLookupErrorAlert: React.FC<ResultLookupErrorAlertProps> = ({
  message,
  onRetry,
}) => (
  <div className="p-2 bg-red-900/50 border border-red-800 rounded-lg text-center space-y-2">
    <p role="alert" className="text-[11px] text-red-200 font-medium">
      {message}
    </p>
    <button
      type="button"
      onClick={onRetry}
      className="px-3 py-1.5 bg-red-800 hover:bg-red-700 text-white font-bold text-[10px] uppercase rounded-lg transition-colors"
    >
      Retry
    </button>
  </div>
);

interface MatchResultFormDialogProps {
  onClose: () => void;
  onFinalized: (context: FinalizedMatchContext) => void;
}

/**
 * Result form mounted only while the modal is open, so every opening starts
 * with a fresh form and a fresh recorded-result check.
 */
const MatchResultFormDialog: React.FC<MatchResultFormDialogProps> = ({
  onClose,
  onFinalized,
}) => {
  const { isPeriodActive, periodNumber } = useAppSelector(
    (state) => state.match,
  );
  const form = useMatchResultForm({ onFinalized });

  const handleSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void form.submit();
  };

  return (
    <dialog
      open
      aria-modal="true"
      aria-labelledby="modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 w-full h-full max-w-none max-h-none border-none m-0"
    >
      <div className="w-full max-w-xs bg-gray-900 border border-gray-800 text-white rounded-2xl shadow-2xl p-4 flex flex-col space-y-4">
        <header className="border-b border-gray-800 pb-2 text-center">
          <h3
            id="modal-title"
            className="text-sm font-black uppercase text-emerald-400 tracking-wider"
          >
            Match Result Finalization
          </h3>
          <p className="text-[10px] text-gray-400 mt-0.5">
            Confirm scores and weather/pool temperature
          </p>
        </header>

        {isPeriodActive && (
          <div
            role="note"
            className="p-2 text-[10px] bg-amber-900/40 border border-amber-800 text-amber-200 rounded-lg text-center font-medium"
          >
            Period {periodNumber} is currently active. Finalizing will
            automatically end the active period and close player lineups.
          </div>
        )}

        {form.isResultAlreadyRecorded && (
          <div
            role="note"
            className="p-2 text-[10px] bg-indigo-950/60 border border-indigo-800 text-indigo-200 rounded-lg text-center font-medium"
          >
            {RECORDED_RESULT_NOTE}
          </div>
        )}

        {form.resultLookupError && (
          <ResultLookupErrorAlert
            message={form.resultLookupError}
            onRetry={form.retryResultCheck}
          />
        )}

        {form.errorMessage && (
          <div
            role="alert"
            className="p-2 text-[11px] bg-red-900/50 border border-red-800 text-red-200 rounded-lg text-center font-medium"
          >
            {form.errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <ScoreField
            inputId="home-score-input"
            label="Home Team Score"
            value={form.homeScoreInput}
            disabled={form.areResultInputsDisabled}
            onChange={form.changeHomeScore}
            onStep={form.stepHomeScore}
          />

          <ScoreField
            inputId="guest-score-input"
            label="Guest Team Score"
            value={form.guestScoreInput}
            disabled={form.areResultInputsDisabled}
            onChange={form.changeGuestScore}
            onStep={form.stepGuestScore}
          />

          <TemperatureField
            value={form.temperatureInput}
            isValid={form.isValidTemperature}
            disabled={form.areResultInputsDisabled}
            onChange={form.changeTemperature}
          />

          <div className="pt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={form.isSubmitting}
              className="py-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-300 font-bold text-xs uppercase rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!form.isFormValid}
              className="py-3 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-800 disabled:text-gray-500 text-white font-black text-xs uppercase rounded-xl transition-colors shadow-lg"
            >
              {form.isSubmitting ? "Submitting..." : "Confirm & Submit"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};

export const MatchResultModal: React.FC<MatchResultModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const dispatch = useAppDispatch();
  const [completedMatch, setCompletedMatch] =
    useState<FinalizedMatchContext | null>(null);

  const handleReportClose = () => {
    setCompletedMatch(null);

    dispatch(navigateToMyMatches());
    dispatch(resetMatchState());

    onSuccess?.();
    onClose();
  };

  if (completedMatch) {
    return (
      <MatchReportModal
        isOpen
        matchId={completedMatch.matchId}
        teamId={completedMatch.teamId}
        playground={completedMatch.playground}
        shotMap={completedMatch.shotMap}
        reviewVideoUrl={completedMatch.reviewVideoUrl}
        onClose={handleReportClose}
      />
    );
  }

  if (!isOpen) return null;

  return (
    <MatchResultFormDialog onClose={onClose} onFinalized={setCompletedMatch} />
  );
};
