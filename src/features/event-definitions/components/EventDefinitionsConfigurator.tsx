import React, { useCallback, useEffect, useId, useRef } from "react";
import { ModalDialog } from "../../matches/components/ModalDialog";
import {
  MAX_SCORE_VALUE,
  useEventDefinitionsConfigurator,
  type UseEventDefinitionsConfiguratorOptions,
} from "../hooks/useEventDefinitionsConfigurator";

export type EventDefinitionsConfiguratorProps =
  UseEventDefinitionsConfiguratorOptions & {
    onModalOpenChange?: (isOpen: boolean) => void;
  };

const getTextColorClass = (
  isEnabled: boolean,
  isPositive?: boolean,
): string => {
  if (!isEnabled) {
    return "text-gray-500";
  }
  return isPositive ? "text-emerald-400" : "text-rose-400";
};

export const EventDefinitionsConfigurator: React.FC<
  EventDefinitionsConfiguratorProps
> = (props) => {
  const selectAllCheckboxId = useId();
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const {
    activeTab,
    loading,
    saving,
    creating,
    definitionsReady,
    error,
    isModalOpen,
    isConfirmZeroModalOpen,
    modalError,
    newName,
    newShortName,
    newIsShot,
    newIsTeamEvent,
    newScore,
    isLocked,
    activeCategoryDefs,
    activePositiveCount,
    activeNegativeCount,
    isAllActiveCategorySelected,
    isActiveCategoryIndeterminate,
    setActiveTab,
    setIsModalOpen,
    setNewName,
    setNewShortName,
    setNewIsShot,
    setNewIsTeamEvent,
    setNewScore,
    setCreating,
    handleToggleEnabled,
    handleToggleAll,
    handleMove,
    handleSavePreset,
    handleConfirmDefaultPreset,
    handleCancelDefaultPreset,
    handleCreateCustom,
    handleDeleteCustom,
  } = useEventDefinitionsConfigurator(props);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = Boolean(
        isActiveCategoryIndeterminate,
      );
    }
  }, [isActiveCategoryIndeterminate, loading]);

  const handleCloseCreateModal = useCallback(() => {
    if (!creating) {
      setIsModalOpen(false);
    }
  }, [creating, setIsModalOpen]);

  const isAnyModalOpen = isModalOpen || isConfirmZeroModalOpen;
  const { onModalOpenChange } = props;

  useEffect(() => {
    onModalOpenChange?.(isAnyModalOpen);
    return () => {
      onModalOpenChange?.(false);
    };
  }, [isAnyModalOpen, onModalOpenChange]);

  if (loading) {
    return (
      <div className="p-4 text-center text-xs text-gray-400">
        Loading action definitions...
      </div>
    );
  }

  const isPositiveTab = activeTab === "POSITIVE";
  const activeCategorySelectedCount = isPositiveTab
    ? activePositiveCount
    : activeNegativeCount;

  return (
    <div className="w-full bg-gray-950 text-gray-100 p-3 rounded-xl border border-gray-800 space-y-3">
      <div inert={isAnyModalOpen} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-gray-200">
              Configure TTA Actions
            </h3>
            <p className="text-[11px] text-gray-400">
              Enable, reorder, or add custom action definitions.
            </p>
          </div>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => {
              setCreating(false);
              setIsModalOpen(true);
            }}
            className={`px-2.5 py-1.5 disabled:opacity-50 disabled:cursor-not-allowed rounded border text-xs font-semibold flex items-center gap-1 shrink-0 transition-colors ${
              isPositiveTab
                ? "bg-emerald-950/90 hover:bg-emerald-900/90 border-emerald-500/50 text-emerald-300"
                : "bg-rose-950/90 hover:bg-rose-900/90 border-rose-500/50 text-rose-300"
            }`}
          >
            <svg
              aria-hidden="true"
              className="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 4v16m8-8H4"
              />
            </svg>
            {isPositiveTab ? "Positive Action" : "Negative Action"}
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-2 text-xs bg-red-950/80 border border-red-800 text-red-200 rounded-lg"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1 bg-gray-900 p-1 rounded-lg border border-gray-800 text-xs font-bold">
          <button
            type="button"
            disabled={isAnyModalOpen}
            onClick={() => setActiveTab("POSITIVE")}
            className={`py-1.5 rounded-md transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed ${
              isPositiveTab
                ? "bg-gray-800 text-emerald-400 border border-emerald-500/40 shadow-sm"
                : "text-gray-400 hover:text-gray-200"
            }`}
          >
            <span>POSITIVE</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-950 border border-emerald-800 text-emerald-300 font-mono">
              {activePositiveCount}
            </span>
          </button>

          <button
            type="button"
            disabled={isAnyModalOpen}
            onClick={() => setActiveTab("NEGATIVE")}
            className={`py-1.5 rounded-md transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed ${
              !isPositiveTab
                ? "bg-gray-800 text-rose-400 border border-rose-500/40 shadow-sm"
                : "text-gray-400 hover:text-gray-200"
            }`}
          >
            <span>NEGATIVE</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-rose-950 border border-rose-800 text-rose-300 font-mono">
              {activeNegativeCount}
            </span>
          </button>
        </div>

        <div className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-gray-900/60 border border-gray-800/80 text-xs">
          <div className="flex items-center gap-2.5">
            <input
              ref={selectAllRef}
              id={selectAllCheckboxId}
              type="checkbox"
              disabled={isLocked || activeCategoryDefs.length === 0}
              aria-label={`Select all ${activeTab.toLowerCase()} actions`}
              checked={Boolean(isAllActiveCategorySelected)}
              onChange={handleToggleAll}
              className="w-4 h-4 shrink-0 rounded border-gray-700 bg-gray-800 text-blue-600 focus:ring-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            />
            <label
              htmlFor={selectAllCheckboxId}
              className={`text-[11px] font-semibold select-none ${
                isLocked || activeCategoryDefs.length === 0
                  ? "text-gray-500 cursor-not-allowed"
                  : "text-gray-300 cursor-pointer"
              }`}
            >
              Select all
            </label>
          </div>
          <span className="text-[10px] text-gray-400 font-mono">
            {activeCategorySelectedCount} / {activeCategoryDefs.length}
          </span>
        </div>

        <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
          {activeCategoryDefs.length === 0 ? (
            <p className="text-xs text-gray-500 italic text-center py-4">
              No {activeTab.toLowerCase()} definitions available.
            </p>
          ) : (
            activeCategoryDefs.map((def, catIndex) => {
              const defId = def.id;
              if (!defId) return null;

              const isEnabled = Boolean(def.isEnabled);
              const textColorClass = getTextColorClass(
                isEnabled,
                def.isPositive,
              );

              return (
                <div
                  key={defId}
                  className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs transition-colors ${
                    isEnabled
                      ? "bg-gray-900 border-gray-800 text-gray-200"
                      : "bg-gray-950/50 border-gray-900 text-gray-500"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      disabled={isLocked}
                      aria-label={`Enable ${def.name}`}
                      checked={isEnabled}
                      onChange={() => handleToggleEnabled(defId)}
                      className="w-4 h-4 shrink-0 rounded border-gray-700 bg-gray-800 text-blue-600 focus:ring-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <div className="flex flex-col min-w-0 flex-1">
                      <span
                        className={`font-semibold wrap-break-word leading-snug ${textColorClass}`}
                      >
                        {def.name}
                      </span>
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-400 font-mono">
                          {def.shortName}
                        </span>
                        {def.isShot && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-amber-950 border border-amber-800 text-amber-300">
                            Shot
                          </span>
                        )}
                        {def.isTeamEvent && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-sky-950 border border-sky-800 text-sky-300">
                            Team
                          </span>
                        )}
                        {def.isCustom && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-amber-950 border border-amber-800 text-amber-300">
                            Custom
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {def.isCustom && (
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => handleDeleteCustom(defId)}
                        className="p-1 hover:bg-rose-950 hover:text-rose-400 rounded text-gray-500 disabled:opacity-20 transition-colors mr-1"
                        aria-label="Delete Custom Action"
                        title="Delete Custom Action"
                      >
                        <svg
                          aria-hidden="true"
                          className="w-3.5 h-3.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                          />
                        </svg>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isLocked || catIndex === 0}
                      onClick={() => handleMove(defId, "up")}
                      className="p-1 hover:bg-gray-800 rounded disabled:opacity-20 text-gray-400"
                      aria-label="Move Up"
                      title="Move Up"
                    >
                      <svg
                        aria-hidden="true"
                        className="w-3.5 h-3.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 15l7-7 7 7"
                        />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={
                        isLocked || catIndex === activeCategoryDefs.length - 1
                      }
                      onClick={() => handleMove(defId, "down")}
                      className="p-1 hover:bg-gray-800 rounded disabled:opacity-20 text-gray-400"
                      aria-label="Move Down"
                      title="Move Down"
                    >
                      <svg
                        aria-hidden="true"
                        className="w-3.5 h-3.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M19 9l-7 7-7-7"
                        />
                      </svg>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <button
          type="button"
          onClick={handleSavePreset}
          disabled={isLocked || !definitionsReady}
          className="w-full py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-800 text-white font-bold rounded-lg text-xs uppercase tracking-wider transition-colors"
        >
          {saving ? "Saving Preset..." : "Confirm Active Preset"}
        </button>
      </div>

      {isModalOpen && (
        <ModalDialog
          isOpen={isModalOpen}
          onClose={handleCloseCreateModal}
          titleId="create-custom-action-title"
          title="Create Custom Action"
          titleClassName="text-gray-200"
        >
          <div
            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
              isPositiveTab
                ? "bg-emerald-950/40 border-emerald-500/40"
                : "bg-rose-950/40 border-rose-500/40"
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  isPositiveTab ? "bg-emerald-400" : "bg-rose-400"
                }`}
              />
              <span className="text-[11px] text-gray-400">Type:</span>
              <span
                className={`text-[11px] font-bold tracking-wide ${
                  isPositiveTab ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {activeTab}
              </span>
            </div>

            <button
              type="button"
              disabled={creating || isLocked}
              onClick={() =>
                setActiveTab(isPositiveTab ? "NEGATIVE" : "POSITIVE")
              }
              className="text-[11px] font-semibold text-blue-400 hover:text-blue-300 underline underline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isPositiveTab ? "Switch to Negative" : "Switch to Positive"}
            </button>
          </div>

          {modalError && (
            <div
              role="alert"
              className="p-2 text-xs bg-red-950/80 border border-red-800 text-red-200 rounded-lg"
            >
              {modalError}
            </div>
          )}

          <form onSubmit={handleCreateCustom} className="space-y-3">
            <div>
              <label
                htmlFor="customActionName"
                className="block text-[11px] text-gray-400 mb-1"
              >
                Action Name
              </label>
              <input
                id="customActionName"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Counter Attack Goal"
                className="w-full px-2.5 py-1.5 bg-gray-950 border border-gray-800 rounded text-xs text-gray-200 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="customActionShortName"
                className="block text-[11px] text-gray-400 mb-1"
              >
                Short Name / Abbreviation
              </label>
              <input
                id="customActionShortName"
                type="text"
                required
                maxLength={5}
                value={newShortName}
                onChange={(e) => setNewShortName(e.target.value)}
                placeholder="e.g. CAG"
                className="w-full px-2.5 py-1.5 bg-gray-950 border border-gray-800 rounded text-xs text-gray-200 uppercase focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="customActionScore"
                className="block text-[11px] text-gray-400 mb-1"
              >
                Score
              </label>
              <input
                id="customActionScore"
                type="number"
                min={0}
                max={MAX_SCORE_VALUE}
                step={1}
                value={Number.isNaN(newScore) ? "" : newScore}
                onChange={(e) =>
                  setNewScore(
                    e.target.value === "" ? Number.NaN : Number(e.target.value),
                  )
                }
                className="w-full px-2.5 py-1.5 bg-gray-950 border border-gray-800 rounded text-xs text-gray-200 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="isShotCheck"
                checked={newIsShot}
                onChange={(e) => setNewIsShot(e.target.checked)}
                className="w-4 h-4 rounded border-gray-700 bg-gray-800 text-blue-600 focus:ring-0 cursor-pointer"
              />
              <label
                htmlFor="isShotCheck"
                className="text-xs text-amber-300 cursor-pointer"
              >
                Shot action (Goal target map enabled)
              </label>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="isTeamEventCheck"
                checked={newIsTeamEvent}
                onChange={(e) => setNewIsTeamEvent(e.target.checked)}
                className="w-4 h-4 rounded border-gray-700 bg-gray-800 text-blue-600 focus:ring-0 cursor-pointer"
              />
              <label
                htmlFor="isTeamEventCheck"
                className="text-xs text-sky-300 cursor-pointer"
              >
                Team event (excluded from individual player stats)
              </label>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setIsModalOpen(false)}
                className="flex-1 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || isLocked}
                className="flex-1 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {creating ? "Creating..." : "Create"}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {isConfirmZeroModalOpen && (
        <ModalDialog
          isOpen={isConfirmZeroModalOpen}
          onClose={handleCancelDefaultPreset}
          titleId="zero-action-confirmation-title"
          title="No Actions Selected"
        >
          <p className="text-xs text-gray-300">
            You haven't selected any TTA actions, so your current preset was not
            modified. Your previously saved preset will be used, or standard
            default actions if no preset exists.
          </p>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={handleCancelDefaultPreset}
              className="flex-1 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDefaultPreset}
              className="flex-1 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold"
            >
              Confirm
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
