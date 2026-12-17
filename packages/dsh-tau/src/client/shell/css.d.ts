/** A stylesheet, which the bundle loads as its text. */
declare module '*.css' {
  const css: string;
  // The bundle's text loader gives a stylesheet as its module's default export.
  // eslint-disable-next-line no-restricted-syntax
  export default css;
}
