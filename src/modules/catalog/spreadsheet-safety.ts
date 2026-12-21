const SPREADSHEET_FORMULA_PATTERN = /^'*[=+\-@\t\r]/;
const NEUTRALIZED_FORMULA_PATTERN = /^'+(?=[=+\-@\t\r])/;

export function neutralizeSpreadsheetFormula(text: string): string {
  return SPREADSHEET_FORMULA_PATTERN.test(text) ? `'${text}` : text;
}

export function restoreNeutralizedSpreadsheetFormula(text: string): string {
  return NEUTRALIZED_FORMULA_PATTERN.test(text) ? text.slice(1) : text;
}
