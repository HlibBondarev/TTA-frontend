import { act, fireEvent, screen } from "@testing-library/react";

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
