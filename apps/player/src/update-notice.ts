import type { UiStrings } from './ui-strings';

/**
 * The line that offers a new version (ADR-0010, revision M4-4): at the bottom of the page, shown
 * by boot on the title screen and over the settings only.
 */
export interface UpdateNotice {
  readonly element: HTMLElement;
  setVisible(visible: boolean): void;
}

export function createUpdateNotice(doc: Document, s: UiStrings, apply: () => void): UpdateNotice {
  const element = doc.createElement('div');
  element.className = 'update-notice';
  element.setAttribute('role', 'status');
  element.hidden = true;
  const text = doc.createElement('span');
  text.textContent = s.updateReady;
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = s.updateApply;
  button.addEventListener('click', () => {
    button.disabled = true;
    apply();
  });
  element.append(text, button);
  return {
    element,
    setVisible(visible) {
      if (element.hidden === !visible) return;
      element.hidden = !visible;
    },
  };
}
