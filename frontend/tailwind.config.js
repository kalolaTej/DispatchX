/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        tomato: {
          50: "#fff1f2",
          100: "#ffe4e6",
          500: "#ef4444",
          600: "#e11d48",
          700: "#be123c"
        }
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"]
      }
    }
  },
  plugins: []
};
