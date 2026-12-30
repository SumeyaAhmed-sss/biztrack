/** Strip characters the standard Helvetica (WinAnsi) font can't encode. */
export const winAnsi = (s: string) =>
  s
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/[^ -~ -ÿ]/g, "?");
