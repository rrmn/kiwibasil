/** @type {import('tailwindcss').Config} */
module.exports = {
    content: ['./src/**/*.{html,ts}'],
    theme: {
        extend: {
            fontFamily: {
                sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
                bangers: ['Bangers', 'cursive'],
            },
            colors: {
                brand: {
                    50: '#f0fdf4', 100: '#dcfce7', 200: '#bbf7d0', 300: '#86efac', 400: '#4ade80',
                    500: '#22c55e', 600: '#16a34a', 700: '#15803d', 800: '#166534', 900: '#14532d',
                },
            },
            boxShadow: {
                soft: '0 8px 30px rgba(0, 0, 0, 0.04)',
                glow: '0 20px 40px -10px rgba(34, 197, 94, 0.25)',
                pink: '0 20px 45px -12px rgba(244, 114, 182, 0.22)',
            },
            keyframes: {
                blob: {
                    '0%': { transform: 'translate(0px, 0px) scale(1)' },
                    '50%': { transform: 'translate(30px, -40px) scale(1.08)' },
                    '100%': { transform: 'translate(-15px, 15px) scale(0.96)' },
                },
            },
            animation: {
                blob: 'blob 12s infinite alternate cubic-bezier(0.4, 0, 0.2, 1)',
            },
        },
    },
    plugins: [],
};