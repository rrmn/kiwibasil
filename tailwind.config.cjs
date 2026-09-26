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
                pop: {
                    '0%': { transform: 'scale(1)' },
                    '50%': { transform: 'scale(1.08)' },
                    '100%': { transform: 'scale(1)' },
                },
                'pop-in': {
                    '0%': { opacity: '0', transform: 'scale(0.85) translateY(6px)' },
                    '100%': { opacity: '1', transform: 'scale(1) translateY(0)' },
                },
                'fade-up': {
                    '0%': { opacity: '0', transform: 'translateY(24px)' },
                    '100%': { opacity: '1', transform: 'translateY(0)' },
                },
                'panel-in': {
                    '0%': { opacity: '0', transform: 'translateY(10px)' },
                    '100%': { opacity: '1', transform: 'translateY(0)' },
                },
                'modal-in': {
                    '0%': { opacity: '0', transform: 'scale(0.94) translateY(8px)' },
                    '100%': { opacity: '1', transform: 'scale(1) translateY(0)' },
                },
                'toast-in': {
                    '0%': { opacity: '0', transform: 'translateY(12px) scale(0.95)' },
                    '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
                },
                'toast-out': {
                    '0%': { opacity: '1' },
                    '100%': { opacity: '0', transform: 'translateY(8px)' },
                },
                'check-pop': {
                    '0%': { transform: 'scale(0)' },
                    '60%': { transform: 'scale(1.25)' },
                    '100%': { transform: 'scale(1)' },
                },
                'confetti-fall': {
                    '0%': { transform: 'translateY(-5%) rotate(0deg)', opacity: '1' },
                    '100%': { transform: 'translateY(460px) rotate(540deg)', opacity: '0' },
                },
                'bar-shimmer': {
                    '0%': { backgroundPosition: '200% 0' },
                    '100%': { backgroundPosition: '-200% 0' },
                },
            },
            animation: {
                blob: 'blob 12s infinite alternate cubic-bezier(0.4, 0, 0.2, 1)',
                pop: 'pop 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                'pop-in': 'pop-in 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
                'fade-up': 'fade-up 0.7s cubic-bezier(0.16, 1, 0.3, 1) both',
                'panel-in': 'panel-in 0.35s cubic-bezier(0.16, 1, 0.3, 1) both',
                'modal-in': 'modal-in 0.3s cubic-bezier(0.16, 1, 0.3, 1) both',
                'toast-in': 'toast-in 0.3s cubic-bezier(0.16, 1, 0.3, 1) both',
                'toast-out': 'toast-out 0.25s ease-in both',
                'check-pop': 'check-pop 0.45s cubic-bezier(0.16, 1, 0.3, 1) both',
                'confetti-fall': 'confetti-fall 1.8s ease-in forwards',
                'bar-shimmer': 'bar-shimmer 2.2s linear infinite',
            },
        },
    },
    plugins: [],
};