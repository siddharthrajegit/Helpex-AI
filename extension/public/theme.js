const colors = ["background", "surface", "text", "link", "border"];

export function validTheme(theme) {
  return Boolean(theme && colors.every((key) => /^#[\da-f]{6}$/i.test(theme[key])));
}

export function makeCss(theme) {
  return `
    html, body { background: ${theme.background} !important; color: ${theme.text} !important; }
    :where(main, article, section, header, footer, nav, aside, dialog, form, table, details, input, textarea, select, button, [role="dialog"], [role="navigation"], [role="main"], [class~="card"]) {
      background-color: ${theme.surface} !important; color: ${theme.text} !important; border-color: ${theme.border} !important;
    }
    :where(p, h1, h2, h3, h4, h5, h6, label, li, td, th, blockquote, small, code) { color: ${theme.text} !important; }
    :where(a, a:visited) { color: ${theme.link} !important; }
  `;
}
