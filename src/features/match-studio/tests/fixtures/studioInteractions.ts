import { act, fireEvent, screen, within } from "@testing-library/react";

/** Short names for what a user does in the Match Studio tests. */

export const clickButton = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

/** Clicks a button and lets the requests it starts settle. */
export const clickButtonAndSettle = (name: string | RegExp): Promise<void> =>
  act(async () => {
    clickButton(name);
    await Promise.resolve();
  });

export const changeField = (label: string | RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

export const chooseFiles = (label: string, files: File[]): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { files } });
};

export const changeSelect = (select: HTMLElement, value: string): void => {
  fireEvent.change(select, { target: { value } });
};

/*
 * Text queries for the views with many buttons. A query for a role is slow there, because it
 * computes the accessible name of every one of them.
 */

/** Clicks what shows a text, in the whole document or only in a part of it. */
export const clickText = (
  text: string | RegExp,
  container: HTMLElement = document.body,
): void => {
  fireEvent.click(within(container).getByText(text));
};

/** Finds a panel by its title. */
export const getPanel = (title: string | RegExp): HTMLElement => {
  const heading = screen.getByText(title, { selector: "h2" });
  const panel = heading.closest("section");
  if (!panel) throw new Error(`"${heading.textContent}" is no panel.`);
  return panel;
};

/** Finds the button of a player on the board of a team. */
export const getCap = (
  capNumber: number,
  teamName = "Lions",
): HTMLButtonElement => {
  const lastName = within(getPanel(teamName)).getByText(`Player${capNumber}`);
  const cap = lastName.closest("button");
  if (!cap) throw new Error(`Player ${capNumber} has no button.`);
  return cap;
};

/** Clicks players of the home team one after the other. */
export const clickCaps = (...capNumbers: readonly number[]): void => {
  for (const capNumber of capNumbers) fireEvent.click(getCap(capNumber));
};
