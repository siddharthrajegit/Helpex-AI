const colors = ["background", "surface", "text", "link", "border"];

function isDark(hex) {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}

export function validTheme(theme) {
  return Boolean(
    theme &&
    colors.every((key) => /^#[\da-f]{6}$/i.test(theme[key])) &&
    (theme.invert === undefined || typeof theme.invert === "boolean"),
  );
}

export function makeCss(theme) {
  if (theme.invert) {
    return `
      :root { color-scheme: dark !important; }
      html { filter: invert(1) hue-rotate(180deg) !important; background-color: #ffffff !important; min-height: 100vh !important; }
      :where(img, video, canvas, iframe, embed, object, svg image) { filter: invert(1) hue-rotate(180deg) !important; }
    `;
  }
  const scheme = isDark(theme.background) ? "dark" : "light";
  return `
    :root { color-scheme: ${scheme} !important; }
    html, body { background: ${theme.background} !important; color: ${theme.text} !important; }
    :where(main, article, section, header, footer, nav, aside, dialog, form, table, details, input, textarea, select, button, pre, [role="dialog"], [role="navigation"], [role="main"], [role="menu"], [role="listbox"], [role="tooltip"], [class~="card"], [class*="modal"]) {
      background-color: ${theme.surface} !important; color: ${theme.text} !important; border-color: ${theme.border} !important;
    }
    :where(input, textarea)::placeholder { color: ${theme.text} !important; opacity: 0.65 !important; }
    :where(p, h1, h2, h3, h4, h5, h6, label, li, td, th, blockquote, small, code, pre) { color: ${theme.text} !important; }
    :where(a, a:visited) { color: ${theme.link} !important; }
  `;
}
