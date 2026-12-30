import { renderHook, act, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { useEventDefinitionsConfigurator } from "../hooks/useEventDefinitionsConfigurator";
import {
  eventDefinitionService,
  type EventDefinitionResponse,
} from "../../../services/eventDefinitionService";
import { replaceSportEventDefinitionsInDb } from "../../../db/eventService";
import { db } from "../../../db/ttaDatabase";

let mockAuth0User: { sub?: string; email?: string } | undefined = {
  sub: "auth0|user-123",
};

vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    get user() {
      return mockAuth0User;
    },
  }),
}));

let mockReduxState: Record<string, unknown> = {
  auth: { currentUserId: "auth0|user-123" },
};

vi.mock("react-redux", () => ({
  useSelector: (fn: (state: unknown) => unknown) => fn(mockReduxState),
}));

vi.mock("../../../services/eventDefinitionService", () => ({
  eventDefinitionService: {
    getAvailableForSport: vi.fn(),
    savePreset: vi.fn(),
    createCustom: vi.fn(),
    softDeleteCustom: vi.fn(),
  },
}));

vi.mock("../../../db/eventService", () => ({
  replaceSportEventDefinitionsInDb: vi.fn(),
}));

vi.mock("../../../db/ttaDatabase", () => ({
  db: {
    eventdefinitions: {
      put: vi.fn().mockResolvedValue("def-custom"),
    },
  },
}));

describe("useEventDefinitionsConfigurator", () => {
  const mockSportId = "water-polo";

  const mockDefinitions = [
    {
      id: "def-1",
      name: "Goal",
      score: 1,
      shortName: "G",
      isPositive: true,
      isShot: true,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      id: "def-2",
      name: "Assist",
      shortName: "A",
      isPositive: true,
      isShot: false,
      isEnabled: true,
      sortOrder: 2,
    },
    {
      id: "def-3",
      name: "Exclusion",
      shortName: "EX",
      isPositive: false,
      isShot: false,
      foulImpact: "PersonalFoul" as const,
      penaltyDurationSeconds: 20,
      isEnabled: true,
      sortOrder: 3,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth0User = { sub: "auth0|user-123" };
    mockReduxState = { auth: { currentUserId: "auth0|user-123" } };
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue(
      mockDefinitions,
    );
  });

  it("should load available definitions and sync to Dexie on mount", async () => {
    const onLoadStateChange = vi.fn();
    const onChange = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onLoadStateChange,
        onChange,
      }),
    );

    expect(result.current.loading).toBe(true);

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(eventDefinitionService.getAvailableForSport).toHaveBeenCalledWith(
      mockSportId,
    );
    expect(replaceSportEventDefinitionsInDb).toHaveBeenCalled();
    expect(onLoadStateChange).toHaveBeenCalledWith(true);
    expect(onChange).toHaveBeenCalledWith(["def-1", "def-2", "def-3"]);
    expect(result.current.definitionsReady).toBe(true);
    expect(result.current.definitions).toHaveLength(3);
  });

  it("should trigger onPresetModified and update isEnabled state when toggling definition", async () => {
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const initialCalls = vi.mocked(replaceSportEventDefinitionsInDb).mock.calls
      .length;

    act(() => {
      result.current.handleToggleEnabled("def-1");
    });

    expect(onPresetModified).toHaveBeenCalledTimes(1);
    expect(replaceSportEventDefinitionsInDb).toHaveBeenCalledTimes(
      initialCalls + 1,
    );

    const toggledDef = result.current.definitions.find((d) => d.id === "def-1");
    expect(toggledDef?.isEnabled).toBe(false);
  });

  it("should reset isAllActiveCategorySelected and set indeterminate when a single item in active category is unchecked", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.isAllActiveCategorySelected).toBe(true);
    expect(result.current.isActiveCategoryIndeterminate).toBe(false);

    // Uncheck one positive action
    act(() => {
      result.current.handleToggleEnabled("def-1");
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.isActiveCategoryIndeterminate).toBe(true);

    // Uncheck the remaining positive action
    act(() => {
      result.current.handleToggleEnabled("def-2");
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.isActiveCategoryIndeterminate).toBe(false);
  });

  it("should toggle all definitions only within POSITIVE tab without affecting NEGATIVE definitions", async () => {
    const onPresetModified = vi.fn();
    const onChange = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
        onChange,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.activeTab).toBe("POSITIVE");
    expect(result.current.isAllActiveCategorySelected).toBe(true);

    // Unselect all POSITIVE definitions
    act(() => {
      result.current.handleToggleAll();
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.activePositiveCount).toBe(0);
    // NEGATIVE definition remains enabled
    expect(result.current.activeNegativeCount).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith(["def-3"]);
    expect(onPresetModified).toHaveBeenCalledTimes(1);

    // Re-select all POSITIVE definitions
    act(() => {
      result.current.handleToggleAll();
    });

    expect(result.current.isAllActiveCategorySelected).toBe(true);
    expect(result.current.activePositiveCount).toBe(2);
    expect(result.current.activeNegativeCount).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith(["def-1", "def-2", "def-3"]);
    expect(onPresetModified).toHaveBeenCalledTimes(2);
  });

  it("should toggle all definitions only within NEGATIVE tab without affecting POSITIVE definitions", async () => {
    const onPresetModified = vi.fn();
    const onChange = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
        onChange,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setActiveTab("NEGATIVE");
    });

    expect(result.current.isAllActiveCategorySelected).toBe(true);

    // Unselect all NEGATIVE definitions
    act(() => {
      result.current.handleToggleAll();
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.activeNegativeCount).toBe(0);
    // POSITIVE definitions remain enabled
    expect(result.current.activePositiveCount).toBe(2);
    expect(onChange).toHaveBeenLastCalledWith(["def-1", "def-2"]);
    expect(onPresetModified).toHaveBeenCalledTimes(1);

    // Re-select all NEGATIVE definitions
    act(() => {
      result.current.handleToggleAll();
    });

    expect(result.current.isAllActiveCategorySelected).toBe(true);
    expect(result.current.activeNegativeCount).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith(["def-1", "def-2", "def-3"]);
    expect(onPresetModified).toHaveBeenCalledTimes(2);
  });

  it("should enable all items in active category when only a subset is currently selected", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: true,
        sortOrder: 1,
      },
      {
        id: "def-2",
        name: "Assist",
        shortName: "A",
        isPositive: true,
        isEnabled: false,
        sortOrder: 2,
      },
    ]);

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.isActiveCategoryIndeterminate).toBe(true);

    act(() => {
      result.current.handleToggleAll();
    });

    expect(result.current.isAllActiveCategorySelected).toBe(true);
    expect(result.current.isActiveCategoryIndeterminate).toBe(false);
    expect(result.current.activePositiveCount).toBe(2);
  });

  it("should report error if syncToDexie fails during handleToggleAll", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    vi.mocked(replaceSportEventDefinitionsInDb).mockRejectedValueOnce(
      new Error("Dexie sync failed during bulk toggle"),
    );

    act(() => {
      result.current.handleToggleAll();
    });

    await waitFor(() => {
      expect(result.current.error).toBe("Dexie sync failed during bulk toggle");
    });
  });

  it("should ignore handleToggleAll when active category has no definitions", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: true,
        sortOrder: 1,
      },
    ]);

    const onPresetModified = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setActiveTab("NEGATIVE");
    });

    expect(result.current.isAllActiveCategorySelected).toBe(false);
    expect(result.current.isActiveCategoryIndeterminate).toBe(false);

    act(() => {
      result.current.handleToggleAll();
    });

    expect(onPresetModified).not.toHaveBeenCalled();
  });

  it("should report error if syncToDexie fails during handleToggleEnabled", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.definitionsReady).toBe(true);
    expect(result.current.error).toBeNull();

    vi.mocked(replaceSportEventDefinitionsInDb).mockRejectedValueOnce(
      new Error("Dexie sync failed during toggle"),
    );

    act(() => {
      result.current.handleToggleEnabled("def-1");
    });

    await waitFor(() => {
      expect(result.current.error).toBe("Dexie sync failed during toggle");
    });
  });

  it("should ignore handleToggleEnabled if item ID is not found", async () => {
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.handleToggleEnabled("non-existent-id");
    });

    expect(onPresetModified).not.toHaveBeenCalled();
  });

  it("should handle moving items up and down within active tab category", async () => {
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.handleMove("def-2", "up");
    });

    expect(onPresetModified).toHaveBeenCalledTimes(1);
    expect(result.current.definitions[0].id).toBe("def-2");
    expect(result.current.definitions[1].id).toBe("def-1");

    act(() => {
      result.current.handleMove("def-2", "up");
    });
    expect(onPresetModified).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleMove("def-2", "down");
    });
    expect(onPresetModified).toHaveBeenCalledTimes(2);
    expect(result.current.definitions[0].id).toBe("def-1");
  });

  it("should report error if syncToDexie fails during handleMove", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.definitionsReady).toBe(true);
    expect(result.current.error).toBeNull();

    vi.mocked(replaceSportEventDefinitionsInDb).mockRejectedValueOnce(
      new Error("Dexie sync failed during move"),
    );

    act(() => {
      result.current.handleMove("def-2", "up");
    });

    await waitFor(() => {
      expect(result.current.error).toBe("Dexie sync failed during move");
    });
  });

  it("should resolve currentUserId from Redux auth.user.id fallback when auth0 and currentUserId are missing", async () => {
    mockAuth0User = undefined;
    mockReduxState = { auth: { user: { id: "redux-user-456" } } };

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(replaceSportEventDefinitionsInDb).toHaveBeenCalledWith(
      mockSportId,
      expect.any(Array),
      "redux-user-456",
    );
  });

  it("should save preset successfully and trigger onPresetSaved when active actions exist", async () => {
    vi.mocked(eventDefinitionService.savePreset).mockResolvedValue(undefined);
    const onPresetSaved = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetSaved,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(eventDefinitionService.savePreset).toHaveBeenCalledWith(
      mockSportId,
      { eventDefinitionIds: ["def-1", "def-2", "def-3"] },
    );
    expect(onPresetSaved).toHaveBeenCalledTimes(1);
    expect(result.current.isConfirmZeroModalOpen).toBe(false);
  });

  it("should open zero-action confirmation modal when attempting to save with 0 active actions", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: false,
        sortOrder: 1,
      },
    ]);

    const onPresetSaved = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetSaved,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(result.current.isConfirmZeroModalOpen).toBe(true);
    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();
    expect(onPresetSaved).not.toHaveBeenCalled();
  });

  it("should confirm default preset, close modal, and invoke onPresetSaved", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: false,
        sortOrder: 1,
      },
    ]);

    const onPresetSaved = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetSaved,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(result.current.isConfirmZeroModalOpen).toBe(true);

    act(() => {
      result.current.handleConfirmDefaultPreset();
    });

    expect(result.current.isConfirmZeroModalOpen).toBe(false);
    expect(onPresetSaved).toHaveBeenCalledTimes(1);
    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();
  });

  it("should cancel default preset confirmation and keep modal closed without calling onPresetSaved", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: false,
        sortOrder: 1,
      },
    ]);

    const onPresetSaved = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetSaved,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(result.current.isConfirmZeroModalOpen).toBe(true);

    act(() => {
      result.current.handleCancelDefaultPreset();
    });

    expect(result.current.isConfirmZeroModalOpen).toBe(false);
    expect(onPresetSaved).not.toHaveBeenCalled();
  });

  it("should not save preset if definitions are not ready", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockRejectedValue(
      new Error("Fetch failed"),
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();
  });

  it("should handle error during preset saving with generic non-Error exception", async () => {
    vi.mocked(eventDefinitionService.savePreset).mockRejectedValue(
      "String error message",
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleSavePreset();
    });

    expect(result.current.error).toBe("Failed to save user preset.");
  });

  it("should create positive custom definition from POSITIVE tab with isShot flag, persist to Dexie dict, and reset form state", async () => {
    const createdCustomDef = {
      id: "custom-def-99",
      sportId: mockSportId,
      name: "Penalty Goal",
      shortName: "PG",
      isPositive: true,
      isShot: true,
      isCustom: true,
      isEnabled: false,
      sortOrder: 0,
    };

    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue(
      createdCustomDef,
    );
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const getAvailableCallsBefore = vi.mocked(
      eventDefinitionService.getAvailableForSport,
    ).mock.calls.length;

    act(() => {
      result.current.setIsModalOpen(true);
      result.current.setNewName("Penalty Goal");
      result.current.setNewShortName("PG");
      result.current.setNewIsShot(true);
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
      mockSportId,
      expect.objectContaining({
        name: "Penalty Goal",
        shortName: "PG",
        isPositive: true,
        isShot: true,
      }),
    );

    expect(db.eventdefinitions.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "custom-def-99",
        name: "Penalty Goal",
        isPositive: true,
        isShot: true,
        isCustom: true,
      }),
    );
    expect(
      vi.mocked(eventDefinitionService.getAvailableForSport).mock.calls,
    ).toHaveLength(getAvailableCallsBefore);

    expect(result.current.activeTab).toBe("POSITIVE");
    expect(result.current.isModalOpen).toBe(false);
    expect(result.current.newName).toBe("");
    expect(result.current.newShortName).toBe("");
    expect(result.current.newIsShot).toBe(false);
    expect(onPresetModified).toHaveBeenCalled();

    const addedDef = result.current.definitions.find(
      (d) => d.id === "custom-def-99",
    );
    expect(addedDef).toBeDefined();
    expect(addedDef?.isEnabled).toBe(true);
    expect(addedDef?.isShot).toBe(true);
  });

  it("should create negative custom definition when activeTab is NEGATIVE", async () => {
    const createdCustomDef = {
      id: "custom-neg-1",
      sportId: mockSportId,
      name: "Custom Foul",
      shortName: "CF",
      isPositive: false,
      isShot: false,
      isCustom: true,
      isEnabled: true,
      sortOrder: 0,
    };

    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue(
      createdCustomDef,
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setActiveTab("NEGATIVE");
      result.current.setIsModalOpen(true);
      result.current.setNewName("Custom Foul");
      result.current.setNewShortName("CF");
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
      mockSportId,
      expect.objectContaining({
        name: "Custom Foul",
        shortName: "CF",
        isPositive: false,
        isShot: false,
      }),
    );
    expect(result.current.activeTab).toBe("NEGATIVE");
    expect(result.current.isModalOpen).toBe(false);
  });

  it("should reset custom action form inputs and modalError when closing or reopening modal", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setIsModalOpen(true);
      result.current.setNewName("Half Typed Action");
      result.current.setNewShortName("HTA");
      result.current.setNewIsShot(true);
      result.current.setModalError("Duplicate short name");
    });

    expect(result.current.newName).toBe("Half Typed Action");
    expect(result.current.newShortName).toBe("HTA");
    expect(result.current.newIsShot).toBe(true);
    expect(result.current.modalError).toBe("Duplicate short name");

    act(() => {
      result.current.setIsModalOpen(false);
    });

    expect(result.current.isModalOpen).toBe(false);
    expect(result.current.newName).toBe("");
    expect(result.current.newShortName).toBe("");
    expect(result.current.newIsShot).toBe(false);
    expect(result.current.modalError).toBeNull();

    // Populate again and verify reopening via setIsModalOpen(true) also resets fields
    act(() => {
      result.current.setNewName("Stale Name");
      result.current.setNewShortName("SN");
      result.current.setNewIsShot(true);
      result.current.setModalError("Stale error");
    });

    act(() => {
      result.current.setIsModalOpen(true);
    });

    expect(result.current.isModalOpen).toBe(true);
    expect(result.current.newName).toBe("");
    expect(result.current.newShortName).toBe("");
    expect(result.current.newIsShot).toBe(false);
    expect(result.current.modalError).toBeNull();
  });

  it("should preserve typed form inputs when switching activeTab while modal is open", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setIsModalOpen(true);
      result.current.setNewName("Turnover Pass");
      result.current.setNewShortName("TP");
      result.current.setNewIsShot(true);
    });

    act(() => {
      result.current.setActiveTab("NEGATIVE");
    });

    expect(result.current.activeTab).toBe("NEGATIVE");
    expect(result.current.isModalOpen).toBe(true);
    expect(result.current.newName).toBe("Turnover Pass");
    expect(result.current.newShortName).toBe("TP");
    expect(result.current.newIsShot).toBe(true);
  });

  it("should fallback to client-generated UUID when server response ID is missing", async () => {
    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue({
      id: undefined,
      sportId: mockSportId,
      name: "Custom Block",
      shortName: "CB",
      isPositive: true,
      isCustom: true,
    } as unknown as Awaited<
      ReturnType<typeof eventDefinitionService.createCustom>
    >);

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewName("Custom Block");
      result.current.setNewShortName("CB");
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    const addedDef = result.current.definitions.find(
      (d) => d.name === "Custom Block",
    );
    expect(addedDef).toBeDefined();
    expect(typeof addedDef?.id).toBe("string");
    expect(addedDef?.id).not.toBeUndefined();
  });

  it("should preserve draft state and call onPresetModified even if Dexie put rejects during creation", async () => {
    const createdCustomDef = {
      id: "custom-def-100",
      sportId: mockSportId,
      name: "Custom Timeout",
      shortName: "CTO",
      isPositive: true,
      isCustom: true,
      isEnabled: false,
      sortOrder: 0,
    };

    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue(
      createdCustomDef,
    );
    vi.mocked(db.eventdefinitions.put).mockRejectedValueOnce(
      new Error("Dexie put failed"),
    );
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewName("Custom Timeout");
      result.current.setNewShortName("CTO");
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(result.current.modalError).toBeNull();
    expect(onPresetModified).toHaveBeenCalled();

    const addedDef = result.current.definitions.find(
      (d) => d.id === "custom-def-100",
    );
    expect(addedDef).toBeDefined();
    expect(addedDef?.isEnabled).toBe(true);
  });

  it("should handle error during custom definition creation", async () => {
    vi.mocked(eventDefinitionService.createCustom).mockRejectedValue(
      new Error("Creation error"),
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewName("Custom Foul");
      result.current.setNewShortName("CF");
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(result.current.modalError).toBe("Creation error");
  });

  it("should cancel custom definition deletion if user rejects confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleDeleteCustom("def-1");
    });

    expect(eventDefinitionService.softDeleteCustom).not.toHaveBeenCalled();
    expect(onPresetModified).not.toHaveBeenCalled();
  });

  it("should handle error during custom definition deletion", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(eventDefinitionService.softDeleteCustom).mockRejectedValue(
      new Error("Delete failed"),
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleDeleteCustom("def-1");
    });

    expect(result.current.error).toBe("Delete failed");
  });

  it("should handle error when loading definitions fails with non-Error object", async () => {
    vi.mocked(eventDefinitionService.getAvailableForSport).mockRejectedValue(
      "Generic network failure",
    );
    const onLoadStateChange = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onLoadStateChange,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.error).toBe("Failed to load event definitions.");
    expect(result.current.definitionsReady).toBe(false);
    expect(onLoadStateChange).toHaveBeenCalledWith(false);
  });

  it("should successfully delete custom definition, reload definitions, and trigger onPresetModified", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(eventDefinitionService.softDeleteCustom).mockResolvedValue();
    const onPresetModified = vi.fn();

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await result.current.handleDeleteCustom("def-3");
    });

    expect(eventDefinitionService.softDeleteCustom).toHaveBeenCalledWith(
      "def-3",
    );
    expect(eventDefinitionService.getAvailableForSport).toHaveBeenCalledTimes(
      2,
    );
    expect(onPresetModified).toHaveBeenCalled();
  });

  it("should handle error in reloadDefinitions during custom definition deletion", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(eventDefinitionService.softDeleteCustom).mockResolvedValue();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    vi.mocked(
      eventDefinitionService.getAvailableForSport,
    ).mockRejectedValueOnce(new Error("Reload failed"));

    await act(async () => {
      await result.current.handleDeleteCustom("def-3");
    });

    expect(result.current.error).toBe("Reload failed");
    expect(result.current.definitionsReady).toBe(false);
  });

  it("should prevent actions when hook is disabled or locked", async () => {
    const onPresetModified = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        disabled: true,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.handleToggleEnabled("def-1");
      result.current.handleToggleAll();
      result.current.handleMove("def-1", "down");
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
      await result.current.handleDeleteCustom("def-1");
      await result.current.handleSavePreset();
    });

    expect(onPresetModified).not.toHaveBeenCalled();
    expect(eventDefinitionService.createCustom).not.toHaveBeenCalled();
    expect(eventDefinitionService.softDeleteCustom).not.toHaveBeenCalled();
    expect(eventDefinitionService.savePreset).not.toHaveBeenCalled();
  });

  it("should ignore custom definition creation when name or shortName is empty or whitespace", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    act(() => {
      result.current.setNewName("   ");
      result.current.setNewShortName("");
    });

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(eventDefinitionService.createCustom).not.toHaveBeenCalled();
  });

  it("should send integer score to createCustom, persist it to Dexie and keep it in local state", async () => {
    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue({
      id: "custom-score-1",
      sportId: mockSportId,
      name: "Three Pointer",
      shortName: "3P",
      isPositive: true,
      isShot: true,
      isCustom: true,
      isEnabled: false,
      sortOrder: 0,
      score: 3,
    });

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.newScore).toBe(0);

    act(() => {
      result.current.setIsModalOpen(true);
      result.current.setNewName("Three Pointer");
      result.current.setNewShortName("3P");
      result.current.setNewScore(3);
    });

    const fakeEvent = {
      preventDefault: vi.fn(),
    } as unknown as React.SyntheticEvent<HTMLFormElement>;

    await act(async () => {
      await result.current.handleCreateCustom(fakeEvent);
    });

    expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
      mockSportId,
      expect.objectContaining({ score: 3 }),
    );
    expect(db.eventdefinitions.put).toHaveBeenCalledWith(
      expect.objectContaining({ id: "custom-score-1", score: 3 }),
    );
    expect(
      result.current.definitions.find((d) => d.id === "custom-score-1")?.score,
    ).toBe(3);
    expect(result.current.newScore).toBe(0);
  });

  describe("team events", () => {
    const createCustomDefinition = async (
      response: EventDefinitionResponse,
      isTeamEvent?: boolean,
    ) => {
      vi.mocked(eventDefinitionService.createCustom).mockResolvedValue(
        response,
      );
      const { result } = renderHook(() =>
        useEventDefinitionsConfigurator({ sportId: mockSportId }),
      );
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });
      expect(result.current.newIsTeamEvent).toBe(false);

      act(() => {
        result.current.setIsModalOpen(true);
        result.current.setNewName("Bench Timeout");
        result.current.setNewShortName("BT");
        if (isTeamEvent !== undefined) {
          result.current.setNewIsTeamEvent(isTeamEvent);
        }
      });
      await act(async () => {
        await result.current.handleCreateCustom({
          preventDefault: vi.fn(),
        } as unknown as React.SyntheticEvent<HTMLFormElement>);
      });
      return result;
    };

    it("should send isTeamEvent to createCustom, persist it to Dexie and reset the flag", async () => {
      const result = await createCustomDefinition(
        { id: "custom-team-1", name: "Bench Timeout", isTeamEvent: true },
        true,
      );

      expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
        mockSportId,
        expect.objectContaining({ isTeamEvent: true }),
      );
      expect(db.eventdefinitions.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: "custom-team-1", isTeamEvent: true }),
      );
      expect(
        result.current.definitions.find((d) => d.id === "custom-team-1")
          ?.isTeamEvent,
      ).toBe(true);
      expect(result.current.newIsTeamEvent).toBe(false);
    });

    it("should create a player-level definition by default", async () => {
      await createCustomDefinition({ id: "custom-solo-1", isTeamEvent: false });

      expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
        mockSportId,
        expect.objectContaining({ isTeamEvent: false }),
      );
      expect(db.eventdefinitions.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: "custom-solo-1", isTeamEvent: false }),
      );
    });

    it("should store the possession change and the own goal flag of the response", async () => {
      const result = await createCustomDefinition({
        id: "custom-own-goal",
        possessionChange: "Lost",
        isOwnGoal: true,
      });

      const stored = { possessionChange: "Lost", isOwnGoal: true };
      expect(db.eventdefinitions.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: "custom-own-goal", ...stored }),
      );
      expect(
        result.current.definitions.find((d) => d.id === "custom-own-goal"),
      ).toMatchObject(stored);
    });

    it("should keep the submitted flag when the response omits it", async () => {
      await createCustomDefinition({ id: "custom-team-2" }, true);

      expect(db.eventdefinitions.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: "custom-team-2", isTeamEvent: true }),
      );
    });

    it("should forget the flag when the dialog is closed", async () => {
      const { result } = renderHook(() =>
        useEventDefinitionsConfigurator({ sportId: mockSportId }),
      );
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.setIsModalOpen(true);
        result.current.setNewIsTeamEvent(true);
      });
      expect(result.current.newIsTeamEvent).toBe(true);
      act(() => {
        result.current.setIsModalOpen(false);
      });

      expect(result.current.newIsTeamEvent).toBe(false);
    });

    it("should sync isTeamEvent of loaded definitions to Dexie and omit it when unknown", async () => {
      vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue([
        {
          id: "def-timeout",
          name: "Timeout",
          isTeamEvent: true,
          possessionChange: "None",
          isOwnGoal: false,
          sortOrder: 1,
        },
        { id: "def-legacy", name: "Legacy", sortOrder: 2 },
      ]);
      renderHook(() =>
        useEventDefinitionsConfigurator({ sportId: mockSportId }),
      );

      await waitFor(() => {
        expect(replaceSportEventDefinitionsInDb).toHaveBeenCalled();
      });

      const [, records] = vi.mocked(replaceSportEventDefinitionsInDb).mock
        .calls[0];
      const timeout = records.find((record) => record.id === "def-timeout");
      const legacy = records.find((record) => record.id === "def-legacy");
      expect(timeout).toMatchObject({
        isTeamEvent: true,
        possessionChange: "None",
        isOwnGoal: false,
      });
      expect(legacy).not.toHaveProperty("isTeamEvent");
      expect(legacy).not.toHaveProperty("possessionChange");
      expect(legacy).not.toHaveProperty("isOwnGoal");
    });
  });

  it("should accept a zero score", async () => {
    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue({
      id: "custom-score-0",
      sportId: mockSportId,
      name: "Neutral",
      shortName: "NE",
      isPositive: true,
      isShot: false,
      isCustom: true,
      isEnabled: false,
      sortOrder: 0,
      score: 0,
    });

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewName("Neutral");
      result.current.setNewShortName("NE");
    });

    await act(async () => {
      await result.current.handleCreateCustom({
        preventDefault: vi.fn(),
      } as unknown as React.SyntheticEvent<HTMLFormElement>);
    });

    expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
      mockSportId,
      expect.objectContaining({ score: 0 }),
    );
  });

  it("should accept max int32 score 2147483647", async () => {
    vi.mocked(eventDefinitionService.createCustom).mockResolvedValue({
      id: "custom-score-max",
      sportId: mockSportId,
      name: "Max Score",
      shortName: "MS",
      isPositive: true,
      isShot: false,
      isCustom: true,
      isEnabled: false,
      sortOrder: 0,
      score: 2_147_483_647,
    });

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewName("Max Score");
      result.current.setNewShortName("MS");
      result.current.setNewScore(2_147_483_647);
    });

    await act(async () => {
      await result.current.handleCreateCustom({
        preventDefault: vi.fn(),
      } as unknown as React.SyntheticEvent<HTMLFormElement>);
    });

    expect(eventDefinitionService.createCustom).toHaveBeenCalledWith(
      mockSportId,
      expect.objectContaining({ score: 2_147_483_647 }),
    );
  });

  it.each([-1, 1.5, Number.NaN, 2_147_483_648])(
    "should reject invalid score %s without calling createCustom",
    async (invalidScore) => {
      const { result } = renderHook(() =>
        useEventDefinitionsConfigurator({ sportId: mockSportId }),
      );

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      act(() => {
        result.current.setNewName("Bad Score");
        result.current.setNewShortName("BS");
        result.current.setNewScore(invalidScore);
      });

      await act(async () => {
        await result.current.handleCreateCustom({
          preventDefault: vi.fn(),
        } as unknown as React.SyntheticEvent<HTMLFormElement>);
      });

      expect(eventDefinitionService.createCustom).not.toHaveBeenCalled();
      expect(result.current.modalError).toBe(
        "Score must be an integer between 0 and 2147483647.",
      );
    },
  );

  it("should reset score to 0 when the modal is closed or reopened", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setNewScore(5);
    });
    expect(result.current.newScore).toBe(5);

    act(() => {
      result.current.setIsModalOpen(false);
    });
    expect(result.current.newScore).toBe(0);
  });

  it("should handle moving items in NEGATIVE tab category", async () => {
    const negativeDefs = [
      {
        id: "neg-1",
        name: "Foul 1",
        shortName: "F1",
        isPositive: false,
        isEnabled: true,
        sortOrder: 1,
      },
      {
        id: "neg-2",
        name: "Foul 2",
        shortName: "F2",
        isPositive: false,
        isEnabled: true,
        sortOrder: 2,
      },
    ];
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue(
      negativeDefs,
    );

    const onPresetModified = vi.fn();
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({
        sportId: mockSportId,
        onPresetModified,
      }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.setActiveTab("NEGATIVE");
    });

    act(() => {
      result.current.handleMove("neg-2", "up");
    });

    expect(onPresetModified).toHaveBeenCalled();
    expect(result.current.definitions[0].id).toBe("neg-2");
    expect(result.current.definitions[1].id).toBe("neg-1");
  });

  it("should handle toggling an item to enabled when no other items in category are enabled", async () => {
    const allDisabled = [
      {
        id: "def-1",
        name: "Goal",
        score: 1,
        shortName: "G",
        isPositive: true,
        isEnabled: false,
        sortOrder: 1,
      },
      {
        id: "def-2",
        name: "Assist",
        shortName: "A",
        isPositive: true,
        isEnabled: false,
        sortOrder: 2,
      },
    ];
    vi.mocked(eventDefinitionService.getAvailableForSport).mockResolvedValue(
      allDisabled,
    );

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.handleToggleEnabled("def-2");
    });

    const toggled = result.current.definitions.find((d) => d.id === "def-2");
    expect(toggled?.isEnabled).toBe(true);
  });

  it("should handle empty sportId gracefully without making API calls", async () => {
    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: "" }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(eventDefinitionService.getAvailableForSport).not.toHaveBeenCalled();
  });

  it("should fallback to Auth0 email when sub is undefined", async () => {
    mockAuth0User = { email: "test@example.com" };

    const { result } = renderHook(() =>
      useEventDefinitionsConfigurator({ sportId: mockSportId }),
    );

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(replaceSportEventDefinitionsInDb).toHaveBeenCalledWith(
      mockSportId,
      expect.any(Array),
      "test@example.com",
    );
  });
});
