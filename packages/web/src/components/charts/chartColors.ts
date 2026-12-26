// Canvas can't read CSS variables, so these repeat the tokens in style.css and flow.css.
// TimeChart.test.ts fails if the two drift apart.
export const chartColors = {
  card: '#14302f',
  inset: '#102927',
  primary: '#f1eee5',
  secondary: '#d4e0d6',
  muted: '#b5c7bb',
  sage: '#bce2cc',
  sand: '#d8c6a2',
  clay: '#d08a5b',
  terracotta: '#d9826c',
  lineSubtle: 'rgba(229, 220, 197, 0.12)',
  lineStrong: 'rgba(229, 220, 197, 0.22)',
};

export const paperChartColors = {
  card: '#fffdf6',
  primary: '#163c34',
  secondary: '#405f53',
  muted: '#51685d',
  sage: '#21634e',
  lineSubtle: '#193e3426',
  lineStrong: '#193e344d',
  // Context beside one highlighted mark.
  quiet: '#739485',
  // Steps of the app's green and clay that stay apart for color-blind readers.
  exhale: '#036946',
  inhale: '#c17335',
};

export const chartFontFamily = "'Avenir Next', 'Helvetica Neue', system-ui, sans-serif";
