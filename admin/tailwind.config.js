/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#f0f6ff',
          100: '#e0edfe',
          200: '#bae0fd',
          300: '#7cc5fb',
          400: '#389ef8',
          500: '#2563eb',
          600: '#1d4ed8',
          700: '#1d40af',
          800: '#1e3a8a', // Deep Government Navy
          900: '#0f172a', // Midnight Slate
          950: '#0a0f1d',
        },
        accent: {
          50: '#f0fdfa',
          100: '#ccfbf1',
          200: '#99f6e4',
          300: '#5eead4',
          400: '#2dd4bf',
          500: '#14b8a6',
          600: '#0d9488', // Subtle Govt Teal
          700: '#0f766e',
          800: '#115e59',
          900: '#134e4a',
        },
        status: {
          draft: '#64748b',
          published: '#2563eb',
          evaluation: '#d97706',
          awarded: '#7c3aed',
          inProgress: '#0284c7',
          approved: '#16a34a',
          rejected: '#dc2626',
          settled: '#059669',
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      }
    },
  },
  plugins: [],
}
