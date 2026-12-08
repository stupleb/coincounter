// For text that reaches Taiga as a string, which it renders as HTML.
export const escape = (text: string) =>
  text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
