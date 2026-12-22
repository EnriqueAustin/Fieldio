const AMOUNT = /\s?\(?\bR\s?\d(?:[\d\s.,]*\d)?\)?/g;

/** Notification text for the field view and lock screens, without rand amounts such as "(R 4 500,00)". */
export const hideAmounts = (text: string) => text.replace(AMOUNT, '');
