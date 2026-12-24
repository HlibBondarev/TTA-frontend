import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ModalDialog } from "../../matches/components/ModalDialog";
import { createStudioEngineClient } from "../services/studioEngineClient";
import {
  checkStudioEngine,
  type EngineCheckResult,
} from "../services/studioEngineCheck";
import { ENGINE_LAUNCH_COMMAND } from "../services/studioEngineError";
import {
  INVALID_API_KEY_MESSAGE,
  INVALID_ENGINE_URL_MESSAGE,
  isValidApiKey,
  normalizeEngineUrl,
  type StudioConnection,
} from "../utils/studioConnectionStorage";
import { FIELD_CLASS, StudioButton, StudioNotice } from "./StudioControls";

const TITLE_ID = "studio-engine-settings-title";
const LABEL_CLASS = "block text-[11px] font-semibold text-gray-400";
const KEY_DROPPED_MESSAGE =
  "The API key was cleared because the engine URL changed. Enter the key of the engine at the new address.";

export interface EngineSettingsDialogProps {
  isOpen: boolean;
  connection: StudioConnection;
  /** Another engine has other projects, so its address waits until the open one is saved. */
  isUrlLocked: boolean;
  onSave: (connection: StudioConnection) => void;
  onClearKey: () => void;
  onClose: () => void;
}

type FormResult = { connection: StudioConnection } | { error: string };

const readForm = (draft: StudioConnection): FormResult => {
  const baseUrl = normalizeEngineUrl(draft.baseUrl);
  if (!baseUrl) return { error: INVALID_ENGINE_URL_MESSAGE };
  const apiKey = draft.apiKey.trim();
  return isValidApiKey(apiKey)
    ? { connection: { ...draft, baseUrl, apiKey } }
    : { error: INVALID_API_KEY_MESSAGE };
};

const EngineSettingsForm: React.FC<
  Omit<EngineSettingsDialogProps, "isOpen">
> = ({ connection, isUrlLocked, onSave, onClearKey, onClose }) => {
  const [draft, setDraft] = useState(connection);
  // Engine that the entered key belongs to; the key is never sent to another one.
  const [keyUrl, setKeyUrl] = useState(() =>
    normalizeEngineUrl(connection.baseUrl),
  );
  const [isKeyDropped, setIsKeyDropped] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<EngineCheckResult | null>(
    null,
  );
  const [isTesting, setIsTesting] = useState(false);
  const testRef = useRef<AbortController | null>(null);

  const updateDraft = (changes: Partial<StudioConnection>) => {
    setIsTesting(false);
    setCheckResult(null);
    setErrorMessage(null);
    setDraft((current) => ({ ...current, ...changes }));
  };

  const [storedKey, setStoredKey] = useState(connection.apiKey);
  if (storedKey !== connection.apiKey) {
    // Another tab has cleared the key, so an unchanged copy in the form must go as well.
    setStoredKey(connection.apiKey);
    if (draft.apiKey === storedKey) {
      const { apiKey, isKeyRemembered } = connection;
      updateDraft({ apiKey, isKeyRemembered });
    }
  }
  const urlId = useId();
  const keyId = useId();
  const rememberId = useId();

  useEffect(() => () => testRef.current?.abort(), []);
  // Also ends a test whose key has just been removed by another tab, before it can report.
  useLayoutEffect(() => {
    if (!isTesting) testRef.current?.abort();
  }, [isTesting]);

  const change = (changes: Partial<StudioConnection>) => {
    testRef.current?.abort();
    updateDraft(changes);
  };

  const changeUrl = (baseUrl: string) => {
    if (draft.apiKey && normalizeEngineUrl(baseUrl) !== keyUrl) {
      change({ baseUrl, apiKey: "", isKeyRemembered: false });
      setIsKeyDropped(true);
    } else {
      change({ baseUrl });
    }
  };

  const changeKey = (apiKey: string) => {
    change({ apiKey });
    setKeyUrl(normalizeEngineUrl(draft.baseUrl));
    setIsKeyDropped(false);
  };

  /** Runs an action with the entered settings, or explains what is wrong with them. */
  const withValidForm = (action: (valid: StudioConnection) => void) => {
    const result = readForm(draft);
    if ("error" in result) {
      setCheckResult(null);
      setErrorMessage(result.error);
    } else {
      setErrorMessage(null);
      action(result.connection);
    }
  };

  const testConnection = async (candidate: StudioConnection) => {
    const controller = new AbortController();
    testRef.current = controller;
    setIsTesting(true);
    setCheckResult(null);
    const result = await checkStudioEngine(createStudioEngineClient(candidate), {
      hasApiKey: candidate.apiKey !== "",
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    setCheckResult(result);
    setIsTesting(false);
  };

  const clearKey = () => {
    change({ apiKey: "", isKeyRemembered: false });
    setIsKeyDropped(false);
    onClearKey();
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        withValidForm((valid) => {
          onSave(valid);
          onClose();
        });
      }}
    >
      <div className="space-y-1">
        <label htmlFor={urlId} className={LABEL_CLASS}>
          Engine URL
        </label>
        <input
          id={urlId}
          type="text"
          inputMode="url"
          spellCheck={false}
          value={draft.baseUrl}
          disabled={isUrlLocked}
          onChange={(event) => changeUrl(event.target.value)}
          className={FIELD_CLASS}
        />
        {isUrlLocked && (
          <p className="text-[11px] text-amber-300">
            Save or close the open project to change the address.
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor={keyId} className={LABEL_CLASS}>
          API Key
        </label>
        <div className="flex gap-2">
          <input
            id={keyId}
            type="password"
            autoComplete="off"
            value={draft.apiKey}
            onChange={(event) => changeKey(event.target.value)}
            className={FIELD_CLASS}
          />
          <StudioButton
            variant="danger"
            disabled={!draft.apiKey && !connection.apiKey}
            onClick={clearKey}
            className="shrink-0"
          >
            Clear Key
          </StudioButton>
        </div>
        {isKeyDropped && (
          <StudioNotice tone="warning">{KEY_DROPPED_MESSAGE}</StudioNotice>
        )}
        <p className="text-[11px] text-gray-500">
          The INTERNAL_API_KEY of the local service. It stays in this browser and
          is sent only to the address above.
        </p>
      </div>

      <div className="flex items-center gap-2">
        <input
          id={rememberId}
          type="checkbox"
          checked={draft.isKeyRemembered}
          onChange={(event) => change({ isKeyRemembered: event.target.checked })}
        />
        <label htmlFor={rememberId} className="text-xs text-gray-300">
          Remember on this device
        </label>
      </div>

      <div className="space-y-1 text-[11px] text-gray-400">
        <p>Start the engine in a terminal:</p>
        <code className="block rounded-lg bg-gray-950 p-2 text-gray-200">
          {ENGINE_LAUNCH_COMMAND}
        </code>
        <p>
          Its STUDIO_ALLOWED_ORIGINS setting must include{" "}
          <code className="text-gray-200">{globalThis.location.origin}</code>.
        </p>
      </div>

      {errorMessage && <StudioNotice tone="error">{errorMessage}</StudioNotice>}
      {checkResult && (
        <StudioNotice
          tone={checkResult.reachability === "connected" ? "success" : "error"}
        >
          {checkResult.message}
        </StudioNotice>
      )}

      <div className="flex justify-end gap-2">
        <StudioButton
          disabled={isTesting}
          onClick={() =>
            withValidForm((valid) => {
              void testConnection(valid);
            })
          }
        >
          {isTesting ? "Testing…" : "Test Connection"}
        </StudioButton>
        <StudioButton type="submit" variant="primary">
          Save Settings
        </StudioButton>
      </div>
    </form>
  );
};

/** Dialog for the address and the API key of the local engine. */
export const EngineSettingsDialog: React.FC<EngineSettingsDialogProps> = ({
  isOpen,
  ...formProps
}) => (
  <ModalDialog
    isOpen={isOpen}
    onClose={formProps.onClose}
    titleId={TITLE_ID}
    title="Local Engine Settings"
    titleClassName="text-amber-400"
    maxWidthClass="max-w-lg"
  >
    <EngineSettingsForm {...formProps} />
  </ModalDialog>
);
