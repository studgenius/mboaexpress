/** @type {import('tailwindcss').Config} */
export default {
  // On a touch screen, nothing stays highlighted under the finger.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {},
  },
  plugins: [],
};
